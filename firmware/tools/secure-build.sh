#!/usr/bin/env bash
# Builds a secure-boot environment: the project in firmware/secure/.
#
#   tools/secure-build.sh [env]        env defaults to "usb-secure"
#
# Leaves secure/.pio/build/<env>/{bootloader,firmware,partitions}.bin,
# unsigned: tools/secure-sign.sh signs them, on the machine that holds the key.
#
# What a plain `pio run` would get wrong:
#
#   The framework. Secure boot and flash encryption are framework settings, so
#   the platform recompiles the Arduino libraries with them -- in place, in
#   the package every other environment shares -- and writes CMake files and
#   components into the project folder. So the firmware/secure project and a
#   PlatformIO home of its own, secure/.pio/core (gitignored), take all of
#   it: usb, uart and CI never see any.
#
#   The bootloader. In this mode the platform builds none from source; it
#   takes the precompiled one, which has neither secure boot nor flash
#   encryption in it. So this builds ESP-IDF's own bootloader project, from
#   the very sdkconfig the application's libraries were compiled with.
#
#   The application's padding. IDF pads a Secure Boot V2 application so that,
#   once signed, it ends exactly on a 64 KB flash page: the chip maps flash in
#   whole pages, and every byte it maps must be under the signature. PlatformIO
#   does not pad, so this makes the image again from the same ELF, padded --
#   after checking that, unpadded, it makes exactly PlatformIO's.
#
#   Two pins in the home's Python environment, revisit both when the platform
#   is upgraded:
#   - pioarduino core 6.1.19. A fresh home gets the newest core, which wants
#     SCons 4.11 where this platform release wants 4.8.1; in a framework
#     compile the two replace each other mid-build ("No module named
#     SCons.Tool.FortranCommon").
#   - bitstring below 5, which dropped the BitStream that espefuse 5.3 imports
#     (and so tools/efuse-report.sh with it).
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_NAME="${1:-usb-secure}"
PIOARDUINO_CORE="6.1.19"
fail() { echo "secure-build: $*" >&2; exit 1; }

PIO="$HOME/.platformio/penv/bin/pio"
[ -x "$PIO" ] || fail "$PIO not found (build any firmware target once first)"
CORE="$PWD/secure/.pio/core"
export PLATFORMIO_CORE_DIR="$CORE"

OUT="secure/.pio/build/$ENV_NAME"
CONFIG="secure/sdkconfig.$ENV_NAME"
config() { sed -n "s/^CONFIG_$1=//p" "$CONFIG" | tr -d '"' | head -1; }

# ------------------------------------------------------------- application
# The platform's own Python environment, pinned (see above).
pin_core() {
  [ -x "$CORE/penv/bin/uv" ] || return 0
  local have
  have=$(ls "$CORE"/penv/lib/python3*/site-packages 2>/dev/null | sed -n 's/^pioarduino-\(.*\)\.dist-info$/\1/p' | head -1)
  [ "$have" = "$PIOARDUINO_CORE" ] && "$CORE/penv/bin/python" -c 'from bitstring import BitStream' 2>/dev/null && return 0
  echo "==> pinning pioarduino core $PIOARDUINO_CORE (was ${have:-none}) and bitstring below 5"
  "$CORE/penv/bin/uv" pip install -q --python "$CORE/penv/bin/python" "pioarduino==$PIOARDUINO_CORE" "bitstring<5"
}

echo "==> building the application"
# Made fresh every time: the padded one below replaces PlatformIO's, and
# PlatformIO would not notice.
rm -f "$OUT/firmware.bin" "$OUT/bootloader.bin"
pin_core
# A fresh home installs its environment during the first run, with the newest
# core in it: pin it and go again. The framework compile is kept.
"$PIO" run -d secure -e "$ENV_NAME" || { pin_core && "$PIO" run -d secure -e "$ENV_NAME"; } || fail "build failed"

grep -q '^CONFIG_SECURE_BOOT_V2_ENABLED=y' "$CONFIG" || fail "$ENV_NAME is not configured for Secure Boot V2"
grep -q '^CONFIG_SECURE_SIGNED_APPS_RSA_SCHEME=y' "$CONFIG" || fail "$ENV_NAME does not sign with RSA"

ESPTOOL="$CORE/penv/bin/esptool"
FLASH=(--flash-mode "$(config ESPTOOLPY_FLASHMODE)" --flash-freq "$(config ESPTOOLPY_FLASHFREQ)" --flash-size "$(config ESPTOOLPY_FLASHSIZE)")
"$ESPTOOL" --chip esp32s3 elf2image "${FLASH[@]}" -o "$OUT/firmware.unpadded.bin" "$OUT/firmware.elf" >/dev/null
cmp -s "$OUT/firmware.unpadded.bin" "$OUT/firmware.bin" \
  || fail "making the image from firmware.elf does not give PlatformIO's firmware.bin: its elf2image arguments changed"
"$ESPTOOL" --chip esp32s3 elf2image "${FLASH[@]}" --secure-pad-v2 -o "$OUT/firmware.bin" "$OUT/firmware.elf" >/dev/null
rm -f "$OUT/firmware.unpadded.bin"

# ------------------------------------------------------------- bootloader
echo "==> building the secure bootloader"
IDF="$CORE/packages/framework-espidf"
IDF_PY=$(ls -d "$CORE"/penv/.espidf-*/bin/python 2>/dev/null | head -1)
[ -d "$IDF/components/bootloader/subproject" ] || fail "no ESP-IDF in $CORE"
[ -n "$IDF_PY" ] || fail "no ESP-IDF Python environment in $CORE/penv"
# The bootloader project's last step is esptool, which the platform keeps out
# of IDF's environment. The platform's own, the same version as above.
"$IDF_PY" -c 'import esptool, rich_click' 2>/dev/null \
  || "$CORE/penv/bin/uv" pip install -q --python "$IDF_PY" "$CORE/packages/tool-esptoolpy" "bitstring<5" \
  || fail "could not install esptool into $IDF_PY"

BL="secure/.pio/bootloader/$ENV_NAME"
rm -rf "$BL"
mkdir -p "$BL"
cp "$CONFIG" "$BL/sdkconfig"
(
  export PATH="$CORE/packages/toolchain-xtensa-esp-elf/bin:$CORE/packages/tool-cmake/bin:$CORE/packages/tool-ninja:$PATH"
  # The arguments IDF's own build gives this project
  # (components/bootloader/project_include.cmake).
  cmake -G Ninja -S "$IDF/components/bootloader/subproject" -B "$BL/build" \
    -DSDKCONFIG="$PWD/$BL/sdkconfig" -DIDF_PATH="$IDF" -DIDF_TARGET=esp32s3 \
    -DPYTHON_DEPS_CHECKED=1 -DPYTHON="$IDF_PY" \
    -DEXTRA_COMPONENT_DIRS="$IDF/components/bootloader" \
    -DPROJECT_SOURCE_DIR="$PWD/secure" -DIGNORE_EXTRA_COMPONENT=
  ninja -C "$BL/build"
) >"$BL/build.log" 2>&1 || { tail -15 "$BL/build.log" >&2; fail "bootloader build failed (log: $BL/build.log)"; }
cmp -s "$CONFIG" "$BL/sdkconfig" || fail "the bootloader build changed its sdkconfig, so it is not the application's"
cp "$BL/build/bootloader.bin" "$OUT/bootloader.bin"

size() { wc -c <"$1" | tr -d ' '; }
echo "==> $ENV_NAME built, unsigned: bootloader $(size "$OUT/bootloader.bin") bytes, application $(size "$OUT/firmware.bin") bytes"
