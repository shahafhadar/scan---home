#!/usr/bin/env bash
# Makes the Secure Boot signing key. Run once, by the owner, on the machine that
# already holds the firmware signing key.
#
#   tools/secure-keygen.sh
#
# RSA-3072: the only scheme the ESP32-S3's ROM verifies (Secure Boot V2). It is
# a second key, next to the one ota-release.sh uses, and it guards something
# else: that key decides which images the server will hand out; this one
# decides which images a board will run at all -- checked by the chip's ROM
# before any of our code, on every boot.
#
# Writes, readable by you alone:
#   ~/.scancart-signing/secure-boot/secure-boot-v2.pem       the private key
# and into the repository, where it belongs (public, like ota_public_key.h):
#   firmware/secure-boot/secure-boot-v2.pub.pem              its public half
#
# The digest it prints is what a board burns into eFuse on its first secure
# boot. A board that has burned it runs only images this key signed, for the
# rest of its life. Lose the key and those boards can never be updated again:
# back the directory up offline before the first board is secured.
#
# The private key is never printed, never copied, and never leaves this
# directory; the subdirectory keeps it out of the way of ota-release.sh and
# device-card.sh, which each expect exactly one key in ~/.scancart-signing.
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "secure-keygen: $*" >&2; exit 1; }

# esptool's own tools, from the secure build's PlatformIO home if it exists,
# else from the regular one.
BIN="$PWD/secure/.pio/core/penv/bin"
[ -x "$BIN/espsecure" ] || BIN="$HOME/.platformio/penv/bin"
ESPSECURE="$BIN/espsecure"
[ -x "$ESPSECURE" ] || fail "espsecure not found in $BIN (build the firmware once first)"

DIR="$HOME/.scancart-signing/secure-boot"
KEY="$DIR/secure-boot-v2.pem"
PUB="secure-boot/secure-boot-v2.pub.pem"

[ -e "$KEY" ] && fail "a key already exists at $KEY -- refusing to replace it (boards may already trust it)"

mkdir -p "$DIR" secure-boot
chmod 700 "$HOME/.scancart-signing" "$DIR"
umask 077

"$ESPSECURE" generate-signing-key --version 2 --scheme rsa3072 "$KEY" >/dev/null
chmod 600 "$KEY"
openssl pkey -in "$KEY" -pubout -out "$PUB" 2>/dev/null || fail "could not extract the public key"
chmod 644 "$PUB"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
"$ESPSECURE" digest-sbv2-public-key --keyfile "$PUB" --output "$WORK/digest.bin" >/dev/null
DIGEST=$(xxd -p -c 64 "$WORK/digest.bin")

echo "==> secure boot key made"
echo "    private: $KEY (yours alone; never in the repository)"
echo "    public:  firmware/$PUB (commit it)"
echo "    digest:  $DIGEST"
echo
echo "Before securing any board: back up $DIR offline."
