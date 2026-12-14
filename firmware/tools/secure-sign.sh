#!/usr/bin/env bash
# Signs a secure build's bootloader and application with the Secure Boot key.
# Run by the owner, like ota-release.sh: it reads the private key in place and
# writes only signed images.
#
#   tools/secure-sign.sh [env]        env defaults to "usb-secure"
#
# Builds the environment (tools/secure-build.sh), then for the bootloader and
# the application:
#   1. signs it (Secure Boot V2, RSA-3072), which appends a signature sector
#   2. verifies the result against the public key committed in
#      firmware/secure-boot/secure-boot-v2.pub.pem -- the key boards trust,
#      not whatever key happens to be on this machine
# and leaves secure/.pio/build/<env>/{bootloader,firmware}-signed.bin for
# secure-first-flash.sh. Nothing is uploaded and nothing touches a board.
#
# Environment:
#   SCANCART_SECURE_BOOT_KEY   path to the private key (default:
#                              ~/.scancart-signing/secure-boot/secure-boot-v2.pem)
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_NAME="${1:-usb-secure}"
fail() { echo "secure-sign: $*" >&2; exit 1; }

# esptool's own tools, from the secure build's PlatformIO home if it exists,
# else from the regular one.
BIN="$PWD/secure/.pio/core/penv/bin"
[ -x "$BIN/espsecure" ] || BIN="$HOME/.platformio/penv/bin"
ESPSECURE="$BIN/espsecure"
[ -x "$ESPSECURE" ] || fail "espsecure not found in $BIN (build the firmware once first)"
KEY="${SCANCART_SECURE_BOOT_KEY:-$HOME/.scancart-signing/secure-boot/secure-boot-v2.pem}"
PUB="secure-boot/secure-boot-v2.pub.pem"
[ -r "$KEY" ] || fail "cannot read the secure boot key (tools/secure-keygen.sh makes it)"
[ -r "$PUB" ] || fail "no public key at firmware/$PUB -- run tools/secure-keygen.sh, and commit what it writes there"

# The key on this machine must be the one boards are told to trust.
cmp -s <(openssl pkey -in "$KEY" -pubout -outform DER 2>/dev/null) <(openssl pkey -pubin -in "$PUB" -outform DER 2>/dev/null) \
  || fail "this key does not match firmware/$PUB"

echo "==> building $ENV_NAME"
tools/secure-build.sh "$ENV_NAME" >/dev/null || fail "build failed (run tools/secure-build.sh $ENV_NAME to see why)"
OUT="secure/.pio/build/$ENV_NAME"

for part in bootloader firmware; do
  [ -f "$OUT/$part.bin" ] || fail "no $part.bin in $OUT"
  "$ESPSECURE" sign-data --version 2 --keyfile "$KEY" --output "$OUT/$part-signed.bin" "$OUT/$part.bin" >/dev/null \
    || fail "signing $part failed"
  "$ESPSECURE" verify-signature --version 2 --keyfile "$PUB" "$OUT/$part-signed.bin" >/dev/null \
    || fail "the fresh signature on $part does not verify against firmware/$PUB"
  echo "    $part: signed and verified ($(wc -c <"$OUT/$part-signed.bin" | tr -d ' ') bytes)"
done

# The bootloader must still fit below the partition table once signed.
TABLE=$(sed -n 's/^CONFIG_PARTITION_TABLE_OFFSET=//p' "secure/sdkconfig.$ENV_NAME" 2>/dev/null | head -1 || true)
if [ -n "$TABLE" ]; then
  size=$(wc -c <"$OUT/bootloader-signed.bin" | tr -d ' ')
  [ "$size" -le $((TABLE)) ] || fail "the signed bootloader ($size bytes) runs past the partition table at $TABLE"
fi
echo "==> ready for tools/secure-first-flash.sh (a board's first secure boot) or ota-release.sh $ENV_NAME"
