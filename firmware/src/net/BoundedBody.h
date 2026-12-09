#pragma once
#include <Arduino.h>
#include <cstddef>
#include <cstdint>

/**
 * Collects a response body up to a hard cap. Used for replies that arrive
 * without a Content-Length (chunked): the cap cannot be checked up front, so
 * it is enforced while the bytes come in, and the first byte past it is
 * refused rather than buffered.
 *
 * Pure logic, so the native tests cover it; the Stream adapter that hands it
 * to HTTPClient lives in Uplink.cpp.
 */
class BoundedBody {
 public:
  // The whole cap up front: one allocation per reply. Appending a byte at a
  // time grew the string -- and fragmented the heap -- hundreds of times per
  // request, every minute, on a board whose failures were heap failures.
  BoundedBody(String &out, size_t limit) : out_(out), limit_(limit) {
    out_ = "";
    out_.reserve(limit);
  }

  /** Takes as much of `data` as fits. Returns how many bytes were taken. */
  size_t append(const uint8_t *data, size_t length) {
    const size_t room = limit_ - out_.length();
    const size_t take = length < room ? length : room;
    if (take > 0) out_.concat(reinterpret_cast<const char *>(data), static_cast<unsigned int>(take));
    if (take < length) overflowed_ = true;
    return take;
  }

  bool overflowed() const { return overflowed_; }

 private:
  String &out_;
  const size_t limit_;
  bool overflowed_ = false;
};
