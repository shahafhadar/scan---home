#pragma once
#include <Arduino.h>

/**
 * Who this device is. The key is generated once, on first boot, kept in NVS,
 * and kept for good: reflashing keeps it, and so does a factory reset (since
 * 1.4.0). The server refuses a new key for a serial it already knows, so a
 * device that threw its key away could not register again -- and anyone who
 * could register a new key for a serial could take the device.
 *
 * A factory reset forgets the household instead: the device reports it,
 * signed with this same key, and the card from its box pairs it again
 * (docs/device-cards.md).
 */
namespace DeviceIdentity {

void begin();

// Stable per-device, derived from the factory MAC: "SC-A1B2C3D4E5F6".
const String &serial();

// 64 hex characters: the HMAC key. Sent once, at registration, and stored by
// the server, which signs against the same value.
const String &secretHash();

// Six characters, generated here on first boot rather than handed down by the
// server. That matters: the setup page is the only screen this product has,
// and it is shown before the device has ever reached the network. A code that
// only exists after registration cannot be printed on it.
const String &pairingCode();
void setPairingCode(const String &code);

bool isRegistered();
void setRegistered(bool value);

// Forgets the pairing, so the device can be given away or resold, and marks
// a reset for the server to hear about. Keeps the key.
void factoryReset();

// A factory reset the server has not yet been told about.
bool resetPending();
void clearResetPending();

}  // namespace DeviceIdentity
