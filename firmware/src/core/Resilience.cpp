#include "core/Resilience.h"

namespace Resilience {

bool offerSetupAfterFailure(uint16_t failedAttempts, bool credentialsEverWorked, uint16_t maxAttempts) {
  if (credentialsEverWorked) return false;
  return failedAttempts >= maxAttempts;
}

uint32_t Monitor::noServerWaitMs(uint8_t restartsSoFar) const {
  uint64_t wait = limits_.noServerMs;
  for (uint8_t i = 0; i < restartsSoFar && wait < limits_.noServerMaxMs; i++) wait *= 2;
  return wait > limits_.noServerMaxMs ? limits_.noServerMaxMs : static_cast<uint32_t>(wait);
}

Restart Monitor::check(const Reading &r) {
  // A new image on probation confirms itself or rolls back on its own clock;
  // a restart here would look like a failed boot and undo a good update.
  if (r.onProbation) {
    short_ = false;
    return Restart::None;
  }

  const bool shortNow = r.freeHeap < limits_.lowFreeBytes || r.largestBlock < limits_.lowBlockBytes;
  if (!shortNow) {
    short_ = false;
  } else if (!short_) {
    short_ = true;
    shortSince_ = r.now;
  } else if (r.now - shortSince_ >= limits_.lowMemoryGraceMs) {
    return Restart::LowMemory;
  }

  // Only once the server has been reached this boot: a device on a network
  // with no internet, or still being set up, is not wedged.
  if (r.wifiUp && r.everReachedServer && r.now - r.lastServerAt >= noServerWaitMs(r.noServerRestarts)) {
    return Restart::NoServer;
  }
  return Restart::None;
}

}  // namespace Resilience
