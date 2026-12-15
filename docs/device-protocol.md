# Device protocol (v1)

The prototype's protocol, with the host on HTTPS and pairing moved to the
card in the box (1.4.0; older firmware still registers and works).

## Signing

Every call except `register` carries:

| Header | Value |
|---|---|
| `X-Device-Id` | device serial |
| `X-Timestamp` | unix seconds |
| `X-Signature` | hex `HMAC-SHA256(key = sha256_hex(secret), msg = "<timestamp>.<raw body>")` |

The secret is minted on the device (with the hardware RNG enabled) on first
boot and kept for good, through reflashing and factory resets alike. Its
sha256 is the HMAC key: the device sends it once, at registration, and the
server stores it and signs against it. Requests more than 300 s off the server
clock are refused. A resend inside that window is harmless because scans are
deduplicated by `scan_id`.

## Calls

| Call | Body | Reply |
|---|---|---|
| `POST /api/v1/devices/register` (unsigned) | `{serial, secret_hash, firmware_version?, pairing_code?}` | `201` new / `200` known: `{pairing_code, status, claimed}` / `409` this serial is known under another key |
| `POST /api/v1/devices/reset` | `{}` | `{ok, pairing_code, status: "unclaimed"}` – a factory reset: the household is forgotten, the key stays |
| `GET /api/v1/devices/claim-status` | – | `{claimed, status, pairing_code?}` |
| `POST /api/v1/scans` | `{scan_id, barcode, symbology?, ts?, queued?, quantity?}` | `200 {scan_id, status: added\|bumped\|duplicate, name, identified, quantity}` or `202 {status: held}` before pairing |
| `POST /api/v1/scans/batch` | `{scans: [scan, …≤100]}` | `{results, accepted: [scan_id…]}` – delete from the queue only what is in `accepted` |
| `POST /api/v1/devices/heartbeat` | telemetry, see below | `{ok, claimed, command, update}` – `command` is handed over exactly once; `update` is repeated every beat while it stands |
| `POST /api/v1/devices/diagnostics` | any JSON object ≤16 KB | `{ok}` |
| `GET /api/v1/firmware/<id>.bin`, `<id>.bin.sig` | – (signed over an empty body) | the image / its DER signature, `application/octet-stream`; `404` unless built for this device's build and board |
| `POST /api/v1/firmware/releases` (unsigned; the image signature is the authorisation) | the image, `X-Firmware-Signature: <base64 DER>` | `201 {id, version, build, hw, rollout_percent: 0}` |
| `POST /api/v1/devices/cards` (unsigned; the owner's signature is the authorisation) | `{purpose: "scancart-device-card", serial, code_sha256, host, issued_at, allow_rekey?}`, `X-Card-Signature: <base64 DER>` | `201 {ok, serial, replaced}` / `409` a newer card exists – see [`device-cards.md`](device-cards.md) |

Replies set `Content-Length`, but Vercel streams function responses chunked
whatever the function sets, so the firmware reads both framings and bounds the
body itself.

Heartbeat fields (all optional): `fw, rssi, scanner_attached, keys_seen, uptime,
reset_reason, boot_count, safe_mode, failed_boots, ota_probation, hw, self_test,
free_heap, min_heap, queue_size, queue_failed, queue_dropped, errors,
wifi_reconnects, usb_restarts, build, ota {state, target?, rejected?, error?}`.

`update`, when present, is `{version, path, size, sha256}`: a newer signed image
for this build and board. How it is offered, installed and proved:
[`firmware-ota.md`](firmware-ota.md).

## Pairing

A device registers itself and waits, unpaired. The owner adds it in the app
with the **card from its box**: scanning the card's QR with the phone camera
opens `/pair/<code>`, or the code printed under it can be typed. Holding the
card is the proof; the device does not need to know its code. The fallback is
the six-character code on the device's own setup page (only readable on the
device's WiFi). Both count against ten failed attempts per person per hour.

Registration can create a device but never change one: the same serial with a
different key gets `409`, so nobody can take a device by knowing its serial
(which is its WiFi MAC). An owner releasing a device in the app opens a
30-minute window for a new key, for firmware before 1.4.0 whose factory reset
minted one.

A factory reset (BOOT held 10 s, or the `factory_reset` command) keeps the key
and calls `reset`, signed; the device is then unpaired with a new code, and the
same card pairs it again. Scans made before pairing are kept and replayed into
the list. [`device-cards.md`](device-cards.md) has the whole story.

## Trying it without hardware

```bash
SCAN_HOME_URL=https://<preview-url> npm run fake-device -- register   # prints the code the setup page would show
SCAN_HOME_URL=https://<preview-url> npm run fake-device -- burst
# preview behind Vercel deployment protection: add VERCEL_BYPASS=<Protection Bypass for Automation secret>
```
