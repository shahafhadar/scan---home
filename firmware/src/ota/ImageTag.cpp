#include "ota/ImageTag.h"

#include <cctype>
#include <cstring>

#include "ota/OtaPolicy.h"

namespace {

// The marker is "SCANCART-IMAGE|", but it is never spelled out whole in this
// file. The tag sits in an image's bytes, and so does every string constant
// of the firmware reading it: written as one literal, the marker would turn
// up twice in every image -- and an image with two tags is refused, by this
// code and by the server.
constexpr char kMagic[] = "SCANCART-IMAGE";
constexpr size_t kMagicLength = sizeof(kMagic) - 1;
constexpr char kMagicEnd = '|';

bool sameText(const char *a, const char *b) { return std::strcmp(a, b) == 0; }

bool sameHost(const char *a, const char *b) {
  for (; *a && *b; ++a, ++b) {
    if (std::tolower(static_cast<unsigned char>(*a)) != std::tolower(static_cast<unsigned char>(*b))) return false;
  }
  return *a == *b;
}

bool copyField(char *out, size_t size, const char *value, size_t length) {
  if (length == 0 || length >= size) return false;
  std::memcpy(out, value, length);
  out[length] = '\0';
  return true;
}

bool validBuild(const char *build) {
  for (const char *c = build; *c; ++c) {
    const bool ok = (*c >= 'a' && *c <= 'z') || (*c >= '0' && *c <= '9') || *c == '_' || *c == '-';
    if (!ok) return false;
  }
  return true;
}

/** http(s)://host[:port] -- an origin, with no path and nothing odd in it. */
bool validHost(const char *host) {
  const char *rest = nullptr;
  if (std::strncmp(host, "https://", 8) == 0) rest = host + 8;
  else if (std::strncmp(host, "http://", 7) == 0) rest = host + 7;
  else return false;
  if (*rest == '\0') return false;
  for (const char *c = rest; *c; ++c) {
    if (*c == '/' || *c == '|' || std::isspace(static_cast<unsigned char>(*c))) return false;
  }
  return true;
}

}  // namespace

namespace ImageTag {

void Scanner::feed(const uint8_t *data, size_t length) {
  for (size_t i = 0; i < length; ++i) byte(data[i]);
}

void Scanner::byte(uint8_t b) {
  if (capturing_) {
    if (b == 0) {
      capturing_ = false;
      ended_ = true;
    } else if (textLength_ < kMaxText) {
      text_[textLength_++] = static_cast<char>(b);
    } else {
      capturing_ = false;
      tooLong_ = true;
    }
  }

  // Still looking while capturing: a second marker anywhere, even inside the
  // first tag, makes two tags.
  const char expected = matched_ < kMagicLength ? kMagic[matched_] : kMagicEnd;
  if (static_cast<char>(b) == expected) {
    if (++matched_ == kMagicLength + 1) {
      matched_ = 0;
      if (count_ == 0) capturing_ = true;
      count_++;
    }
  } else {
    // The marker's first letter appears nowhere else in it, so a mismatch
    // can only be the start of a new match, never the middle of one.
    matched_ = static_cast<char>(b) == kMagic[0] ? 1 : 0;
  }
}

bool Scanner::result(Fields &out) const {
  if (count_ != 1 || !ended_ || tooLong_) return false;
  return parse(text_, out);
}

bool parse(const char *text, Fields &out) {
  Fields fields;
  bool haveFw = false, haveBuild = false, haveHw = false, haveHost = false;

  const char *at = text;
  while (*at) {
    const char *end = std::strchr(at, '|');
    if (end == nullptr) return false;  // every field ends in '|', the last one too
    const char *eq = static_cast<const char *>(std::memchr(at, '=', static_cast<size_t>(end - at)));
    if (eq == nullptr || eq == at) return false;
    const size_t keyLength = static_cast<size_t>(eq - at);
    const char *value = eq + 1;
    const size_t valueLength = static_cast<size_t>(end - value);

    auto is = [&](const char *key) { return std::strlen(key) == keyLength && std::strncmp(at, key, keyLength) == 0; };
    if (is("fw")) haveFw = copyField(fields.fw, sizeof(fields.fw), value, valueLength);
    else if (is("build")) haveBuild = copyField(fields.build, sizeof(fields.build), value, valueLength);
    else if (is("hw")) haveHw = copyField(fields.hw, sizeof(fields.hw), value, valueLength);
    else if (is("host")) haveHost = copyField(fields.host, sizeof(fields.host), value, valueLength);
    // Anything else is a field a later image added; this one has no opinion.
    at = end + 1;
  }

  uint32_t code = 0;
  if (!haveFw || !haveBuild || !haveHw || !haveHost) return false;
  if (!OtaPolicy::versionCode(fields.fw, code)) return false;
  if (!validBuild(fields.build) || !validHost(fields.host)) return false;
  out = fields;
  return true;
}

const char *refusal(const Fields &incoming, const char *offeredVersion, const Fields &running) {
  if (!sameText(incoming.fw, offeredVersion)) return "the image is not the version offered";
  if (!OtaPolicy::isNewer(incoming.fw, running.fw)) return "the image is not newer than this one";
  if (!sameText(incoming.build, running.build)) return "the image is for another build";
  if (!sameText(incoming.hw, running.hw)) return "the image is for another board";
  if (!sameHost(incoming.host, running.host)) return "the image talks to another server";
  return nullptr;
}

}  // namespace ImageTag
