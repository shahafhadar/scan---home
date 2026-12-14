#!/usr/bin/env bash
# Shows where a board stands on secure boot and flash encryption. Reads only:
# nothing here writes to the chip, so it is safe to run on any board, any time.
#
#   tools/efuse-report.sh <serial-port>     e.g. /dev/cu.usbserial-110
#   tools/efuse-report.sh --virt            a blank simulated ESP32-S3
#
# eFuses are one-way: a bit, once burned, stays burned. So this runs before
# and after every step of docs/processes/secure-boot.md, and the two reports
# are compared, rather than anyone assuming what a board's fuses say.
#
# Key blocks are read-protected once they hold a key, and this never asks for
# their contents: only which purpose each block was given.
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "efuse-report: $*" >&2; exit 1; }

# esptool's own tools, from the secure build's PlatformIO home if it exists,
# else from the regular one.
BIN="$PWD/secure/.pio/core/penv/bin"
[ -x "$BIN/espsecure" ] || BIN="$HOME/.platformio/penv/bin"
ESPEFUSE="$BIN/espefuse"
[ -x "$ESPEFUSE" ] || fail "espefuse not found in $BIN (build the firmware once first)"

case "${1:-}" in
  --virt) target=(--virt --chip esp32s3) ;;
  /dev/*) target=(--chip esp32s3 --port "$1") ;;
  *) fail "give the board's serial port (/dev/cu.…) or --virt" ;;
esac

summary=$("$ESPEFUSE" "${target[@]}" summary 2>&1) || { echo "$summary" >&2; fail "could not read the eFuses"; }

# One line per field: NAME = value, without the description column.
field() {
  printf '%s\n' "$summary" | awk -v name="$1" '$1 == name { sub(/^.*= /, ""); sub(/ R\/W.*| R\/-.*| -\/W.*| -\/-.*/, ""); print; exit }'
}

echo "secure boot"
for f in SECURE_BOOT_EN SECURE_BOOT_AGGRESSIVE_REVOKE SECURE_BOOT_KEY_REVOKE0 SECURE_BOOT_KEY_REVOKE1 SECURE_BOOT_KEY_REVOKE2; do
  printf '  %-32s %s\n' "$f" "$(field "$f")"
done
echo "flash encryption"
for f in SPI_BOOT_CRYPT_CNT DIS_DOWNLOAD_MANUAL_ENCRYPT; do
  printf '  %-32s %s\n' "$f" "$(field "$f")"
done
echo "key blocks (purpose only)"
for i in 0 1 2 3 4 5; do
  printf '  %-32s %s\n' "KEY_PURPOSE_$i" "$(field "KEY_PURPOSE_$i")"
done
echo "ways in"
for f in DIS_DOWNLOAD_MODE ENABLE_SECURITY_DOWNLOAD DIS_PAD_JTAG DIS_USB_JTAG SOFT_DIS_JTAG DIS_DIRECT_BOOT DIS_DOWNLOAD_ICACHE DIS_DOWNLOAD_DCACHE; do
  printf '  %-32s %s\n' "$f" "$(field "$f")"
done
