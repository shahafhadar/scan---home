#pragma once
#include <cstddef>
#include <cstdint>

/**
 * The tag every image carries about itself, read by the device that is about
 * to install it.
 *
 *   SCANCART-IMAGE|fw=1.6.0|build=usb|hw=esp32s3-devkitc1-n16r8|host=https://…|
 *
 * The signature covers every byte of the image, the tag included. So once the
 * signature checks out, the tag is the signer's own word on what this image
 * is -- and the one thing a server cannot change about it. That is what this
 * checks before the boot slot is switched:
 *
 *   version  exactly the one offered, and newer than what is running. A
 *            genuine but older image (a fixed bug, back again) is refused,
 *            whatever the offer said it was
 *   build    the same build as this one: a usb board never installs a uart
 *            image, nor a development image a production one
 *   hw       the same board revision
 *   host     the same server: an image never moves a device to another host.
 *            Moving one is done with a cable, on purpose
 *
 * Read as the image streams past (it is megabytes; the heap is not), so a tag
 * split across two download chunks is found like any other. Pure logic: tested
 * on the host by test/test_imagetag.cpp.
 */
namespace ImageTag {

struct Fields {
  char fw[17] = {};
  char build[33] = {};
  char hw[65] = {};
  char host[129] = {};
};

/** Finds the tag in a stream of bytes. Exactly one must turn up. */
class Scanner {
 public:
  void feed(const uint8_t *data, size_t length);

  /** How many tags were seen. A real image has one. */
  unsigned count() const { return count_; }

  /**
   * The tag, if exactly one was seen and it is well-formed. Anything else --
   * none, two, one that never ends, one that does not parse -- is false.
   */
  bool result(Fields &out) const;

 private:
  static constexpr size_t kMaxText = 511;

  void byte(uint8_t b);

  size_t matched_ = 0;     // how much of the marker the last bytes matched
  bool capturing_ = false; // inside the first tag's text
  bool tooLong_ = false;
  bool ended_ = false;     // the first tag's text reached its NUL
  char text_[kMaxText + 1] = {};
  size_t textLength_ = 0;
  unsigned count_ = 0;
};

/** "fw=…|build=…|hw=…|host=…|" into fields. False if any is missing or malformed. */
bool parse(const char *text, Fields &out);

/**
 * Whether an image with `incoming` may replace the running one, offered as
 * `offeredVersion`. Null when it may; otherwise the reason, for the log and
 * the heartbeat.
 */
const char *refusal(const Fields &incoming, const char *offeredVersion, const Fields &running);

}  // namespace ImageTag
