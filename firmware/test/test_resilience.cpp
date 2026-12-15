// Host tests for core/Resilience.
#include <cstdio>
#include <cstdlib>

#include "core/Resilience.h"

static int failures = 0;
#define CHECK(cond)                                                    \
  do {                                                                 \
    if (!(cond)) {                                                     \
      std::printf("  FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond);  \
      failures++;                                                      \
    }                                                                  \
  } while (0)

using namespace Resilience;

static const Limits kLimits = {20000, 12000, 5 * 60 * 1000, 30 * 60 * 1000, 8 * 60 * 60 * 1000};

static Reading healthy(uint32_t now) {
  Reading r{};
  r.now = now;
  r.freeHeap = 110000;
  r.largestBlock = 50000;
  r.wifiUp = true;
  r.everReachedServer = true;
  r.lastServerAt = now;
  return r;
}

static void setup_offer() {
  // New credentials that never worked: after three misses, offer setup.
  CHECK(!offerSetupAfterFailure(1, false, 3));
  CHECK(!offerSetupAfterFailure(2, false, 3));
  CHECK(offerSetupAfterFailure(3, false, 3));
  // Credentials that have worked: never, however long the outage.
  CHECK(!offerSetupAfterFailure(3, true, 3));
  CHECK(!offerSetupAfterFailure(500, true, 3));
}

static void memory() {
  Monitor m(kLimits);
  // Healthy: nothing.
  CHECK(m.check(healthy(1000)) == Restart::None);

  // Short for less than the grace: nothing.
  Reading r = healthy(10000);
  r.largestBlock = 8000;
  CHECK(m.check(r) == Restart::None);
  r.now = 10000 + 4 * 60 * 1000;
  r.lastServerAt = r.now;
  CHECK(m.check(r) == Restart::None);
  // Still short past the grace: restart.
  r.now = 10000 + 5 * 60 * 1000;
  r.lastServerAt = r.now;
  CHECK(m.check(r) == Restart::LowMemory);

  // A moment of recovery resets the clock.
  Monitor m2(kLimits);
  Reading s = healthy(0);
  s.freeHeap = 15000;
  CHECK(m2.check(s) == Restart::None);
  Reading ok = healthy(60000);
  CHECK(m2.check(ok) == Restart::None);
  s.now = 6 * 60 * 1000;
  s.lastServerAt = s.now;
  CHECK(m2.check(s) == Restart::None);  // short again, but only just
}

static void server() {
  Monitor m(kLimits);
  Reading r = healthy(0);
  r.lastServerAt = 0;
  r.now = 29 * 60 * 1000;
  CHECK(m.check(r) == Restart::None);
  r.now = 30 * 60 * 1000;
  CHECK(m.check(r) == Restart::NoServer);

  // No WiFi: not our problem to fix by restarting.
  r.wifiUp = false;
  CHECK(m.check(r) == Restart::None);
  // Never reached the server this boot (being set up, no internet): nothing.
  r.wifiUp = true;
  r.everReachedServer = false;
  CHECK(m.check(r) == Restart::None);

  // The wait doubles with each restart in a row, up to the cap.
  CHECK(m.noServerWaitMs(0) == 30u * 60 * 1000);
  CHECK(m.noServerWaitMs(1) == 60u * 60 * 1000);
  CHECK(m.noServerWaitMs(3) == 4u * 60 * 60 * 1000);
  CHECK(m.noServerWaitMs(10) == 8u * 60 * 60 * 1000);
  r.everReachedServer = true;
  r.noServerRestarts = 1;
  r.now = 45 * 60 * 1000;
  CHECK(m.check(r) == Restart::None);
}

static void probation() {
  // A new image proving itself is never restarted from here.
  Monitor m(kLimits);
  Reading r = healthy(0);
  r.onProbation = true;
  r.largestBlock = 100;
  r.lastServerAt = 0;
  r.now = 10 * 60 * 60 * 1000;
  CHECK(m.check(r) == Restart::None);
}

int main() {
  setup_offer();
  memory();
  server();
  probation();
  if (failures == 0) std::printf("resilience: all passed\n");
  return failures == 0 ? 0 : 1;
}
