#!/usr/bin/env bash
# Flashes a blank board with a signed secure build, for its first secure boot.
# Run by the owner, with the board on the bench. docs/processes/secure-boot.md.
#
#   tools/secure-first-flash.sh <serial-port> [env]     env defaults to "usb-secure"
#
# This script writes flash, not eFuses. The eFuses are burned by the board
# itself, on the first boot after this, by the bootloader it writes:
#   - a flash encryption key it generates and never reveals, and the flash
#     encrypted in place
#   - the digest of the Secure Boot public key, and secure boot switched on
#   - JTAG off
# None of that can be undone. From then on the board runs only images signed
# with the Secure Boot key, and its flash is unreadable off the chip.
#
# So it refuses, unless every one of these holds:
#   - the chip is an ESP32-S3 whose security eFuses are all still blank
#   - the signed bootloader and application verify against the public key
#     committed in firmware/secure-boot/ (tools/secure-sign.sh made them)
#   - you type the board's serial back, as it is read off the chip
#
# Then: keep the board powered until it has booted into the application. The
# first boot encrypts the flash in place; pulling power halfway through can
# leave a board that boots nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${1:-}"
ENV_NAME="${2:-usb-secure}"
fail() { echo "secure-first-flash: $*" >&2; exit 1; }

[[ "$PORT" == /dev/* ]] || fail "give the board's serial port (/dev/cu.…): the UART socket, not the USB one"
# esptool's own tools, from the secure build's PlatformIO home if it exists,
# else from the regular one.
BIN="$PWD/secure/.pio/core/penv/bin"
[ -x "$BIN/espsecure" ] || BIN="$HOME/.platformio/penv/bin"
for tool in esptool espsecure; do
  [ -x "$BIN/$tool" ] || fail "$tool not found in $BIN (build the firmware once first)"
done

OUT="secure/.pio/build/$ENV_NAME"
PUB="secure-boot/secure-boot-v2.pub.pem"
CONFIG="secure/sdkconfig.$ENV_NAME"
[ -r "$PUB" ] || fail "no public key at firmware/$PUB"
[ -r "$CONFIG" ] || fail "no sdkconfig at $CONFIG -- run tools/secure-sign.sh $ENV_NAME first"
grep -q '^CONFIG_SECURE_BOOT=y' "$CONFIG" || fail "$ENV_NAME is not a secure boot build"
grep -q '^CONFIG_SECURE_FLASH_ENC_ENABLED=y' "$CONFIG" || fail "$ENV_NAME does not encrypt the flash"
MODE=development
grep -q '^CONFIG_SECURE_FLASH_ENCRYPTION_MODE_RELEASE=y' "$CONFIG" && MODE=release

# ------------------------------------------------------------------ images
for part in bootloader firmware; do
  [ -f "$OUT/$part-signed.bin" ] || fail "no $part-signed.bin -- run tools/secure-sign.sh $ENV_NAME"
  "$BIN/espsecure" verify-signature --version 2 --keyfile "$PUB" "$OUT/$part-signed.bin" >/dev/null 2>&1 \
    || fail "$part-signed.bin does not verify against firmware/$PUB"
done
[ "$OUT/firmware-signed.bin" -nt "$OUT/firmware.bin" ] || fail "firmware.bin is newer than its signed copy -- sign again"
[ "$OUT/bootloader-signed.bin" -nt "$OUT/bootloader.bin" ] || fail "bootloader.bin is newer than its signed copy -- sign again"
TABLE=$(sed -n 's/^CONFIG_PARTITION_TABLE_OFFSET=//p' "$CONFIG" | head -1)
[ -n "$TABLE" ] || fail "no partition table offset in $CONFIG"
[ "$(wc -c <"$OUT/bootloader-signed.bin" | tr -d ' ')" -le $((TABLE)) ] || fail "the signed bootloader runs past the partition table at $TABLE"
# Where the table puts the OTA data and the first app slot.
part() { awk -F, -v name="$1" '/^[[:space:]]*#/ {next} {gsub(/[[:space:]]/, "")} $1 == name {print $4; exit}' secure/partitions.csv; }
OTADATA=$(part otadata)
APP0=$(part app0)
[ -n "$OTADATA" ] && [ -n "$APP0" ] || fail "no otadata or app0 in secure/partitions.csv"
BOOT_APP0=$(find "$PWD/secure/.pio/core/packages/framework-arduinoespressif32/tools/partitions" -name boot_app0.bin 2>/dev/null | head -1)
[ -n "$BOOT_APP0" ] || fail "boot_app0.bin not found in the secure build's framework"
[ -f "$OUT/partitions.bin" ] || fail "no partitions.bin in $OUT"

# ------------------------------------------------------------------ board
echo "==> reading the board on $PORT"
REPORT=$(tools/efuse-report.sh "$PORT") || fail "could not read the board's eFuses"
blank=true
printf '%s\n' "$REPORT" | grep -Eq 'SECURE_BOOT_EN +False' || blank=false
printf '%s\n' "$REPORT" | grep -Eq 'SPI_BOOT_CRYPT_CNT +Disable' || blank=false
[ "$(printf '%s\n' "$REPORT" | grep -Ec 'KEY_PURPOSE_[0-5] +USER')" = 6 ] || blank=false
if [ "$blank" != true ]; then
  printf '%s\n' "$REPORT"
  fail "this board's security eFuses are not blank. This script is only for a board's first time"
fi

MAC=$("$BIN/esptool" --chip esp32s3 --port "$PORT" read-mac 2>/dev/null | sed -n 's/^MAC: *\([0-9a-fA-F:]\{17\}\).*/\1/p' | head -1)
[ -n "$MAC" ] || fail "could not read the chip's MAC"
SERIAL="SC-$(printf '%s' "$MAC" | tr -d ':' | tr '[:lower:]' '[:upper:]')"

echo
echo "    board     $SERIAL"
echo "    build     $ENV_NAME, flash encryption in $MODE mode"
echo "    key       firmware/$PUB"
echo
echo "After this flash, the board's first boot burns its eFuses for good:"
echo "secure boot on, the flash encrypted, JTAG off. It will run only images"
echo "signed with this key, for the rest of its life."
[ "$MODE" = release ] && echo "Release mode: it can no longer be flashed over the cable at all, only updated."
echo
printf 'Type the serial (%s) to go on, anything else to stop: ' "$SERIAL"
read -r answer
[ "$answer" = "$SERIAL" ] || fail "stopped; nothing was written"

# ------------------------------------------------------------------ flash
# "keep": esptool must not rewrite the bootloader's header to match the
# command line -- the header is under the signature, and a changed byte there
# is a bootloader the ROM refuses.
"$BIN/esptool" --chip esp32s3 --port "$PORT" --baud 460800 write-flash \
  --flash-mode keep --flash-freq keep --flash-size keep \
  0x0 "$OUT/bootloader-signed.bin" \
  "$TABLE" "$OUT/partitions.bin" \
  "$OTADATA" "$BOOT_APP0" \
  "$APP0" "$OUT/firmware-signed.bin"

echo
echo "==> written. Now reset the board and watch its first boot on this port:"
echo "    keep it powered until the application logs its version."
echo "    Then: tools/efuse-report.sh $PORT, and compare with the report above."
