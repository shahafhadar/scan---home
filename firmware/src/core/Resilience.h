#pragma once
#include <stdint.h>

/**
 * Decisions about staying alive, kept free of the hardware so they can be
 * tested on the host (test/test_resilience.cpp). main.cpp feeds them what the
 * board measures and acts on the answer.
 */
namespace Resilience {

/**
 * After a failed attempt to join the home WiFi: offer the setup page again?
 *
 * Only for credentials that have never worked -- almost always a mistyped
 * password, and the person is usually still standing there. Credentials that
 * have worked are never thrown away and never answered with an open setup
 * network: a router rebooting, or a power cut that brings the device up
 * before the router, is the common case, and the device just keeps trying.
 * (Before, three misses in about a minute wiped the credentials and opened an
 * unprotected network for anyone nearby.) The owner can still open setup
 * with a short press of the button.
 */
bool offerSetupAfterFailure(uint16_t failedAttempts, bool credentialsEverWorked, uint16_t maxAttempts);

/** Why the device should restart itself, if it should. */
enum class Restart : uint8_t { None, LowMemory, NoServer };

struct Reading {
  uint32_t now;               // ms since boot
  uint32_t freeHeap;          // bytes
  uint32_t largestBlock;      // bytes, the biggest single allocation possible
  bool wifiUp;
  bool everReachedServer;     // since this boot
  uint32_t lastServerAt;      // ms since boot, when everReachedServer
  bool onProbation;           // a new image proving itself: it decides alone
  uint8_t noServerRestarts;   // how many in a row already (kept across boots)
};

struct Limits {
  uint32_t lowFreeBytes;          // below this free heap...
  uint32_t lowBlockBytes;         // ...or this largest block, memory is short
  uint32_t lowMemoryGraceMs;      // for this long without a break: restart
  uint32_t noServerMs;            // WiFi up, server silent this long: restart
  uint32_t noServerMaxMs;         // the wait doubles per restart, up to this
};

/**
 * Watches for the two ways a device quietly stops working while it still
 * looks alive (a green LED, a running loop, a fed watchdog):
 *
 *  - memory that has run short and stays short -- TLS needs one large block,
 *    and once the heap is fragmented below that, every request fails;
 *  - WiFi up but the server unreachable for a long time, the symptom of a
 *    wedged network stack whatever the cause.
 *
 * Both are cured by a restart, which takes a few seconds and loses nothing
 * (unsent scans are on flash). If the server is really down, restarts space
 * themselves out: the wait doubles each time, up to a cap.
 */
class Monitor {
 public:
  explicit Monitor(const Limits &limits) : limits_(limits) {}
  Restart check(const Reading &r);

  /** How long without the server before restarting, given restarts so far. */
  uint32_t noServerWaitMs(uint8_t restartsSoFar) const;

 private:
  Limits limits_;
  uint32_t shortSince_ = 0;
  bool short_ = false;
};

}  // namespace Resilience
