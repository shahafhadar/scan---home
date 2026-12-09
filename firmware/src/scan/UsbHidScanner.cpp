#include "scan/UsbHidScanner.h"

#if defined(SCANNER_USB_HID)
#include "platform/Health.h"
#include "platform/Log.h"
#include "platform/config.h"
#include "scan/HidKeymap.h"

namespace {
constexpr size_t kMaxBarcode = 64;
// Room for a handful of barcodes if loop() falls behind (each message costs
// its length plus a 4-byte header).
constexpr size_t kFinishedBytes = 512;
}  // namespace

void UsbHidScanner::begin() {
  buffer_.reserve(kMaxBarcode);
  if (!finished_) finished_ = xMessageBufferCreate(kFinishedBytes);
  host_.onKeyboard([this](const EspUsbHostKeyboardEvent &event) { onKey(event); });

  host_.onDeviceConnected([this](const EspUsbHostDeviceInfo &info) {
    attached_ = true;
    everAttached_ = true;
    lastSeenAt_ = millis();
    restartBackoffS_ = 0;  // it came back; start over if it goes again
    LOG_I("usb", "attached: vid %04x pid %04x %s %s", info.vid, info.pid, info.manufacturer,
          info.product);
  });
  host_.onDeviceDisconnected([this](const EspUsbHostDeviceInfo &) {
    attached_ = false;
    LOG_W("usb", Err::ScannerLost, "scanner removed");
  });

  // A powered USB hub between the board and the dongle is one way to give the
  // dongle real 5V (the board's own USB-OTG port does not supply VBUS -- see
  // the class comment). With hub tracking on, EspUsbHost opens the hub as a
  // device of its own and fires onDeviceConnected for it, which would set
  // attached_ -- "scanner attached" with no scanner, just a hub. Off, the
  // library leaves the hub to ESP-IDF's hub driver: devices behind it still
  // enumerate, and only they reach the callbacks above. This does not avoid
  // the hub-driver crash EspUsbHost documents for one hub/device combination
  // (that happens with tracking off too). Set before the first begin(), so
  // restartHostIfMissing() keeps the same setting.
  host_.setHubTrackingEnabled(false);

  lastSeenAt_ = millis();
  if (!host_.begin()) {
    LOG_E("usb", Err::ScannerLost, "host failed to start");
    return;
  }
  LOG_I("usb", "host up, waiting for a scanner");
}

void UsbHidScanner::onKey(const EspUsbHostKeyboardEvent &event) {
  // Only key presses. A scanner sends press and release for every character,
  // and counting both would double every digit in the barcode.
  if (!event.pressed) return;
  // Read-modify-write spelled out: `keys_++` on a volatile is deprecated in
  // C++20 and warned about on every build. Nothing subtle is intended here --
  // this counter is only ever written from the USB callback.
  keys_ = keys_ + 1;

  if (HidKeymap::isEnter(event.keycode)) {
    if (buffer_.length() > 0 && finished_) {
      // Never blocks: if loop() is that far behind, dropping a scan beats
      // stalling the USB host.
      xMessageBufferSend(finished_, buffer_.c_str(), buffer_.length(), 0);
    }
    buffer_ = "";
    return;
  }

  // Our own table first, so decoding does not depend on whatever layout the
  // library defaults to -- a barcode must come back byte for byte. The
  // library's own ascii is the fallback for keys we do not map.
  char c = HidKeymap::toChar(event.keycode, HidKeymap::isShift(event.modifiers));
  if (c == 0 && event.ascii >= 0x20 && event.ascii < 0x7F) {
    c = static_cast<char>(event.ascii);
  }
  if (c != 0 && buffer_.length() < kMaxBarcode) buffer_ += c;
}

void UsbHidScanner::restartHostIfMissing() {
  if (attached_) {
    lastSeenAt_ = millis();
    return;
  }

  const uint32_t now = millis();
  if (now - lastSeenAt_ < SCANNER_MISSING_BEFORE_RESTART_MS) return;
  if (nextRestartAt_ != 0 && now < nextRestartAt_) return;
  // Nothing has ever been plugged in this boot (a Bluetooth-only home): a
  // few tries, then leave the host up and listening rather than tearing it
  // down and up every five minutes all day.
  if (!everAttached_ && restarts_ >= SCANNER_RESTARTS_IF_NEVER_SEEN) return;

  restarts_++;
  Health::countUsbRestart();
  LOG_W("usb", Err::ScannerLost, "no scanner for %us, restarting the host (attempt %u)",
        (now - lastSeenAt_) / 1000, restarts_);

  host_.end();
  delay(50);  // the stack needs a moment to release the peripheral
  if (!host_.begin()) LOG_E("usb", Err::ScannerLost, "host restart failed");

  // Back off, so an empty socket is not retried every thirty seconds forever.
  restartBackoffS_ = restartBackoffS_ == 0
                         ? SCANNER_MISSING_BEFORE_RESTART_MS / 1000
                         : min<uint32_t>(restartBackoffS_ * 2, SCANNER_RESTART_MAX_BACKOFF_S);
  nextRestartAt_ = now + restartBackoffS_ * 1000UL;
  lastSeenAt_ = now;
}

bool UsbHidScanner::poll(String &barcode) {
  // The library runs the host stack on its own task, so there is nothing to
  // drive here -- we only collect what the callback has finished assembling,
  // and watch for a scanner that has gone away.
  restartHostIfMissing();

  if (!finished_) return false;
  char received[kMaxBarcode + 1];
  const size_t length = xMessageBufferReceive(finished_, received, kMaxBarcode, 0);
  if (length == 0) return false;
  received[length] = '\0';
  barcode = String(received);
  return true;
}
#endif
