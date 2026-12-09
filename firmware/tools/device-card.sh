#!/usr/bin/env bash
# Makes the card that goes in a device's box: a unique code, registered on the
# server, printed as a QR the owner scans with their phone to add the device.
#
#   tools/device-card.sh <serial | serial-port> [--host URL] [--allow-rekey] [--dry-run]
#
#   serial        SC-XXXXXXXXXXXX (the device's WiFi MAC, as it logs at boot)
#   serial-port   e.g. /dev/cu.usbmodem1101: the serial is read off the chip
#   --host        the server the device talks to (default: the one in
#                 src/local_config.h, i.e. what this machine builds for)
#   --allow-rekey also let the device register a new key in the next 30
#                 minutes -- only for a board that lost its key, or one running
#                 firmware before 1.4.0 that was factory reset
#
# Run by the owner, on the machine that holds the signing key, like
# ota-release.sh. What leaves this computer: the serial, the SHA-256 of the
# code, and a signature. The code itself only ever exists on the card and in
# the label file this writes -- it is never printed here, so it cannot end up
# in a terminal log or a chat.
#
# Running it again for the same device makes a new card and retires the old
# one (a lost card). A factory reset does not: the same card pairs the device
# again, for the same household or the next owner (docs/device-cards.md).
#
# Environment:
#   SCANCART_SIGNING_KEY   path to the private key (default: the one .pem in
#                          ~/.scancart-signing that is not a public key)
#   SCANCART_BYPASS        Vercel protection-bypass value, only if the target
#                          deployment is protected. Never printed.
#   SCANCART_CARDS         where labels go (default ~/scancart-cards)
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET=""
HOST=""
ALLOW_REKEY=false
DRY_RUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="${2:-}"; shift ;;
    --allow-rekey) ALLOW_REKEY=true ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) TARGET="$1" ;;
  esac
  shift
done

fail() { echo "device-card: $*" >&2; exit 1; }

command -v openssl >/dev/null || fail "openssl is required"
command -v curl >/dev/null || fail "curl is required"
command -v python3 >/dev/null || fail "python3 is required"
[ -n "$TARGET" ] || fail "give the device's serial (SC-…) or its serial port"

# ------------------------------------------------------------------ serial
if [[ "$TARGET" == /dev/* ]]; then
  ESPTOOL="$HOME/.platformio/packages/tool-esptoolpy/esptool.py"
  PY=".venv-pio/bin/python"
  [ -x "$PY" ] || PY=python3
  [ -f "$ESPTOOL" ] || fail "esptool not found at $ESPTOOL (build the firmware once first)"
  echo "==> reading the serial from $TARGET"
  MAC=$("$PY" "$ESPTOOL" --port "$TARGET" read_mac 2>/dev/null | sed -n 's/^MAC: *\([0-9a-fA-F:]\{17\}\).*/\1/p' | head -1)
  [ -n "$MAC" ] || fail "could not read the chip's MAC from $TARGET"
  SERIAL="SC-$(printf '%s' "$MAC" | tr -d ':' | tr '[:lower:]' '[:upper:]')"
else
  SERIAL=$(printf '%s' "$TARGET" | tr '[:lower:]' '[:upper:]')
fi
[[ "$SERIAL" =~ ^SC-[0-9A-F]{12}$ ]] || fail "'$SERIAL' is not a device serial (SC- and 12 hex digits)"

# ------------------------------------------------------------------ host
if [ -z "$HOST" ]; then
  HOST=$(sed -n 's/^#define SCANCART_HOST "\(.*\)"/\1/p' src/local_config.h 2>/dev/null | head -1)
fi
HOST="${HOST%/}"
[[ "$HOST" =~ ^https://[^/[:space:]]+$ ]] || fail "host '$HOST' must be https://name (pass --host)"

echo "    device $SERIAL"
echo "    for    $HOST"
[ "$ALLOW_REKEY" = true ] && echo "    and allowing it to register a new key for 30 minutes"

# ------------------------------------------------------------------ code
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"

# Twelve characters from the 32 that cannot be misread (no 0/O, 1/I): 60
# random bits, grouped in fours. 256 is a multiple of 32, so taking each byte
# modulo 32 keeps every character equally likely.
python3 - "$WORK" "$SERIAL" "$HOST" "$ALLOW_REKEY" <<'PY'
import hashlib, json, os, secrets, sys, time
work, serial, host, allow = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "true"
alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
raw = "".join(alphabet[b % 32] for b in secrets.token_bytes(12))
code = f"{raw[0:4]}-{raw[4:8]}-{raw[8:12]}"
manifest = {
    "purpose": "scancart-device-card",
    "serial": serial,
    "code_sha256": hashlib.sha256(raw.encode()).hexdigest(),
    "host": host,
    "issued_at": int(time.time()),
}
if allow:
    manifest["allow_rekey"] = True
with open(os.path.join(work, "code"), "w") as f:
    f.write(code)
with open(os.path.join(work, "manifest.json"), "w") as f:
    f.write(json.dumps(manifest, separators=(",", ":")))
PY

# ------------------------------------------------------------------ key + sign
if [ "$DRY_RUN" = 0 ]; then
  KEY="${SCANCART_SIGNING_KEY:-}"
  if [ -z "$KEY" ]; then
    shopt -s nullglob
    candidates=()
    for f in "$HOME"/.scancart-signing/*.pem; do
      case "$(basename "$f")" in *pub*) ;; *) candidates+=("$f") ;; esac
    done
    [ "${#candidates[@]}" -eq 1 ] || fail "set SCANCART_SIGNING_KEY: found ${#candidates[@]} candidate keys in ~/.scancart-signing"
    KEY="${candidates[0]}"
  fi
  [ -r "$KEY" ] || fail "cannot read the signing key"

  # The server checks cards against the same public key the firmware carries.
  sed -n 's/^ *"\(.*\)\\n" *\\\{0,1\}$/\1/p' src/ota/ota_public_key.h >"$WORK/owner.pub"
  grep -q "BEGIN PUBLIC KEY" "$WORK/owner.pub" || fail "could not read src/ota/ota_public_key.h"
  openssl pkey -in "$KEY" -pubout -out "$WORK/key.pub" 2>/dev/null || fail "the signing key could not be read by openssl"
  cmp -s <(openssl pkey -pubin -in "$WORK/owner.pub" -outform DER) \
         <(openssl pkey -pubin -in "$WORK/key.pub" -outform DER) \
    || fail "this signing key does not match the public key compiled into the firmware"

  openssl dgst -sha256 -sign "$KEY" -out "$WORK/manifest.sig" "$WORK/manifest.json"
  openssl dgst -sha256 -verify "$WORK/owner.pub" -signature "$WORK/manifest.sig" "$WORK/manifest.json" >/dev/null \
    || fail "the fresh signature does not verify; nothing was sent"
  echo "==> signed"

  # ---------------------------------------------------------------- upload
  headers=(-H "Content-Type: application/json" -H "X-Card-Signature: $(openssl base64 -A -in "$WORK/manifest.sig")")
  if [ -n "${SCANCART_BYPASS:-}" ]; then
    headers+=(-H "x-vercel-protection-bypass: $SCANCART_BYPASS")
  fi
  status=$(curl -sS -o "$WORK/response.json" -w '%{http_code}' -X POST \
    "${headers[@]}" --data-binary @"$WORK/manifest.json" "$HOST/api/v1/devices/cards") || fail "upload failed"
  case "$status" in
    201) grep -q '"replaced":true' "$WORK/response.json" && echo "==> registered; the previous card for $SERIAL no longer works" \
                                                         || echo "==> registered" ;;
    *) fail "server answered $status: $(cat "$WORK/response.json")" ;;
  esac
else
  echo "==> dry run: nothing signed or sent. The manifest would be:"
  echo "    $(cat "$WORK/manifest.json")"
fi

# ------------------------------------------------------------------ label
# The QR needs a QR encoder; segno is small and pure Python. It goes into a
# venv of its own the first time, never into the system Python.
VENV=".venv-tools"
if [ ! -x "$VENV/bin/python" ] || ! "$VENV/bin/python" -c "import segno" 2>/dev/null; then
  if [ "$DRY_RUN" = 1 ]; then
    echo "==> dry run: no label (the QR encoder is installed on the first real run)"
    exit 0
  fi
  echo "==> installing the QR encoder (segno) into firmware/$VENV, once"
  python3 -m venv "$VENV" >/dev/null || fail "could not create $VENV"
  "$VENV/bin/pip" install --quiet "segno==1.6.1" || fail "could not install segno"
fi

CARDS="${SCANCART_CARDS:-$HOME/scancart-cards}"
mkdir -p "$CARDS"
chmod 700 "$CARDS"
LABEL="$CARDS/$SERIAL.html"
[ "$DRY_RUN" = 1 ] && LABEL="$CARDS/$SERIAL.dry-run.html"

"$VENV/bin/python" - "$WORK/code" "$SERIAL" "$HOST" "$LABEL" <<'PY'
import html, sys
import segno
code_path, serial, host, label = sys.argv[1:5]
code = open(code_path).read().strip()
# Upper case and the QR's alphanumeric mode would make a smaller code, but the
# path must stay exactly as printed; byte mode at level M is still small.
url = f"{host}/pair/{code}"
qr = segno.make_qr(url, error="m")
svg = qr.svg_inline(scale=4, border=2, dark="#111")
page = f"""<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8">
<title>כרטיס {html.escape(serial[-4:])}</title>
<style>
  @page {{ size: 85mm 55mm; margin: 0 }}
  body {{ margin: 0; font-family: system-ui, sans-serif }}
  .card {{ width: 85mm; height: 55mm; box-sizing: border-box; padding: 4mm 5mm;
          display: flex; gap: 4mm; align-items: center; border: 0.2mm dashed #bbb }}
  .qr svg {{ width: 30mm; height: 30mm; display: block }}
  h1 {{ font-size: 4mm; margin: 0 0 1.5mm }}
  p {{ font-size: 2.8mm; margin: 0 0 1.5mm; line-height: 1.35 }}
  .code {{ direction: ltr; font: 600 4.2mm ui-monospace, monospace; letter-spacing: 0.4mm; margin: 2mm 0 }}
  .small {{ font-size: 2.3mm; color: #555 }}
  @media print {{ .card {{ border: 0 }} }}
</style></head>
<body><div class="card">
  <div class="qr">{svg}</div>
  <div>
    <h1>הוספת הסורק לבית</h1>
    <p>סרקו את הקוד במצלמת הטלפון.</p>
    <div class="code">{html.escape(code)}</div>
    <p class="small">שמרו את הכרטיס: הוא עובד גם אחרי איפוס.<br>סורק ••••{html.escape(serial[-4:])}</p>
  </div>
</div></body></html>
"""
with open(label, "w") as f:
    f.write(page)
PY
chmod 600 "$LABEL"
echo "==> label: $LABEL"
echo "    open it and print it at 100% (business-card size). It holds the code: keep it private."
