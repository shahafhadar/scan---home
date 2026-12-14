/**
 * ImageTag: what a device checks about an image, from the image itself, before
 * it lets that image boot. The cases are the ones a server we lost control of
 * would try: a genuine older image offered as new, an image for another build
 * or board, one built for another server -- and the plumbing ones: a tag split
 * across download chunks, two tags, none.
 *
 *   ./run-tests.sh
 */
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "ota/ImageTag.h"

using ImageTag::Fields;
using ImageTag::Scanner;

namespace {

int failures = 0;

void check(bool condition, const std::string &what) {
  if (condition) return;
  std::printf("  FAIL  %s\n", what.c_str());
  failures++;
}

const std::string kMarker = std::string("SCANCART-") + "IMAGE|";

std::string tag(const std::string &fw = "1.6.0", const std::string &build = "usb",
                const std::string &hw = "esp32s3-devkitc1-n16r8",
                const std::string &host = "https://scan.example.test") {
  return kMarker + "fw=" + fw + "|build=" + build + "|hw=" + hw + "|host=" + host + "|";
}

/** Some image bytes with the tag, NUL-terminated as the compiler leaves it, in the middle. */
std::vector<uint8_t> image(const std::string &tagText) {
  std::vector<uint8_t> bytes(3000, 0xA5);
  // Things that look a little like the marker, but are not it.
  const std::string decoys = std::string("SCANCART-IMAGE") + '\0' + "SCANCART-IMAG|SSCANCART-IMAGE-";
  bytes.insert(bytes.begin() + 100, decoys.begin(), decoys.end());
  std::vector<uint8_t> t(tagText.begin(), tagText.end());
  t.push_back(0);
  bytes.insert(bytes.begin() + 1700, t.begin(), t.end());
  return bytes;
}

bool scan(const std::vector<uint8_t> &bytes, size_t chunk, Fields &out, unsigned *count = nullptr) {
  Scanner scanner;
  for (size_t at = 0; at < bytes.size(); at += chunk) {
    scanner.feed(bytes.data() + at, std::min(chunk, bytes.size() - at));
  }
  if (count) *count = scanner.count();
  return scanner.result(out);
}

Fields running() {
  Fields f;
  std::strcpy(f.fw, "1.5.0");
  std::strcpy(f.build, "usb");
  std::strcpy(f.hw, "esp32s3-devkitc1-n16r8");
  std::strcpy(f.host, "https://scan.example.test");
  return f;
}

void testFindsTheTagWhereverTheChunksFall() {
  const auto bytes = image(tag());
  // Every chunk size from 1 to 40 puts the split somewhere new in the marker.
  for (size_t chunk = 1; chunk <= 40; ++chunk) {
    Fields f;
    check(scan(bytes, chunk, f), "found with chunks of " + std::to_string(chunk));
    check(std::strcmp(f.fw, "1.6.0") == 0 && std::strcmp(f.host, "https://scan.example.test") == 0,
          "fields read with chunks of " + std::to_string(chunk));
  }
  Fields f;
  check(scan(bytes, 4096, f), "found in one chunk");
}

void testExactlyOneTag() {
  Fields f;
  unsigned count = 0;
  std::vector<uint8_t> none(5000, 0x11);
  check(!scan(none, 512, f, &count) && count == 0, "no tag: refused");

  auto two = image(tag());
  const std::string second = tag("1.7.0");
  two.insert(two.end(), second.begin(), second.end());
  two.push_back(0);
  check(!scan(two, 512, f, &count) && count == 2, "two tags: refused");

  // The marker's own spelling, as a reader of it would store it, is not a tag.
  check(scan(image(tag()), 512, f, &count) && count == 1, "decoys are not tags");
}

void testMalformedTags() {
  Fields f;
  check(!scan(image(tag("1.6")), 64, f), "a version that is not major.minor.patch");
  check(!scan(image(tag("1.6.0", "USB build")), 64, f), "a build name with odd characters");
  check(!scan(image(tag("1.6.0", "usb", "esp32s3", "ftp://scan.example.test")), 64, f), "a host that is not http(s)");
  check(!scan(image(tag("1.6.0", "usb", "esp32s3", "https://scan.example.test/evil")), 64, f), "a host with a path");
  check(!scan(image(kMarker + "fw=1.6.0|build=usb|hw=a|host=https://x.test"), 64, f), "a tag without its last |");
  check(!scan(image(kMarker + "fw=1.6.0|build=usb|host=https://x.test|"), 64, f), "a tag without a board");

  // One that never ends: the marker, and then megabytes with no NUL.
  std::vector<uint8_t> endless(kMarker.begin(), kMarker.end());
  endless.insert(endless.end(), 4000, 'x');
  check(!scan(endless, 128, f), "a tag that never ends");

  // A field a later image adds is no reason to refuse it.
  check(scan(image(kMarker + "fw=1.6.0|build=usb|hw=a|host=https://x.test|sb=1|"), 64, f), "an extra field is fine");
}

void testWhatMayReplaceTheRunningImage() {
  Fields good;
  ImageTag::parse("fw=1.6.0|build=usb|hw=esp32s3-devkitc1-n16r8|host=https://scan.example.test|", good);
  const Fields now = running();
  check(ImageTag::refusal(good, "1.6.0", now) == nullptr, "newer, same build, board and host: accepted");

  Fields f = good;
  check(ImageTag::refusal(f, "1.7.0", now) != nullptr, "the image is not the version the offer named");

  std::strcpy(f.fw, "1.4.0");
  check(ImageTag::refusal(f, "1.4.0", now) != nullptr, "an older genuine image: refused");
  std::strcpy(f.fw, "1.5.0");
  check(ImageTag::refusal(f, "1.5.0", now) != nullptr, "the same version again: refused");

  f = good;
  std::strcpy(f.build, "uart");
  check(ImageTag::refusal(f, "1.6.0", now) != nullptr, "another build: refused");
  f = good;
  std::strcpy(f.build, "production");
  check(ImageTag::refusal(f, "1.6.0", now) != nullptr, "a production image on a development board: refused");

  f = good;
  std::strcpy(f.hw, "esp32s3-rev2");
  check(ImageTag::refusal(f, "1.6.0", now) != nullptr, "another board: refused");

  f = good;
  std::strcpy(f.host, "https://scan-dev.example.test");
  check(ImageTag::refusal(f, "1.6.0", now) != nullptr, "another server: refused");
  std::strcpy(f.host, "HTTPS://Scan.Example.Test");
  check(ImageTag::refusal(f, "1.6.0", now) == nullptr, "the same host in other letters: accepted");
}

}  // namespace

int main() {
  testFindsTheTagWhereverTheChunksFall();
  testExactlyOneTag();
  testMalformedTags();
  testWhatMayReplaceTheRunningImage();
  if (failures == 0) std::printf("imagetag: all passed\n");
  return failures == 0 ? 0 : 1;
}
