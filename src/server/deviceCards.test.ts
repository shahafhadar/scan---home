// @vitest-environment node
/**
 * Issuing the card that comes in a device's box, the way
 * firmware/tools/device-card.sh does it: a manifest signed with the owner's
 * key, carrying only the hash of the code.
 */
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as cardsRoute } from "@/app/api/v1/devices/cards/route";
import { db } from "./db";
import { useFirmwareKeyForTests } from "./firmware";
import { FakeDevice, TEST_DATABASE_URL, cardCode, claimByCard, createUser, setupTestDb, teardownTestDb } from "./testing";

const HOST = "https://cards.example.test";

const hashOf = (code: string) => createHash("sha256").update(code.replace(/[^A-Za-z0-9]/g, "").toUpperCase()).digest("hex");

describe.skipIf(!TEST_DATABASE_URL)("device cards", () => {
  let ownerKey: KeyObject;

  beforeAll(async () => {
    await setupTestDb("cards");
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    ownerKey = pair.privateKey;
    useFirmwareKeyForTests(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
  }, 60_000);
  afterAll(async () => {
    useFirmwareKeyForTests(null);
    await teardownTestDb();
  });

  type Manifest = Record<string, unknown>;
  const manifest = (serial: string, code: string, extra: Manifest = {}): Manifest => ({
    purpose: "scancart-device-card",
    serial,
    code_sha256: hashOf(code),
    host: HOST,
    issued_at: Math.floor(Date.now() / 1000),
    ...extra,
  });

  const send = async (body: Manifest | string, opts: { key?: KeyObject; origin?: string; signature?: string } = {}) => {
    const raw = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const signature = opts.signature ?? sign("sha256", raw, { key: opts.key ?? ownerKey, dsaEncoding: "der" }).toString("base64");
    const response = await cardsRoute(
      new Request(`${opts.origin ?? HOST}/api/v1/devices/cards`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-card-signature": signature },
        body: new Uint8Array(raw),
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  it("issues a card that then pairs the device", async () => {
    const device = new FakeDevice();
    await device.register();
    const code = cardCode();
    expect(await send(manifest(device.serial, code))).toMatchObject({ status: 201, body: { ok: true, replaced: false } });

    const user = await createUser();
    expect(await claimByCard(user.id, code)).toMatchObject({ ok: true });
  });

  it("can be issued before the device has ever come online", async () => {
    const code = cardCode();
    expect((await send(manifest("SC-FACTORY0001", code))).status).toBe(201);
  });

  it("stores only the hash of the code", async () => {
    const code = cardCode();
    await send(manifest("SC-HASHONLY01", code));
    const row = (await db().query(`SELECT code_hash FROM public.device_cards WHERE serial = 'SC-HASHONLY01'`)).rows[0];
    expect(row.code_hash).toBe(hashOf(code));
    expect(JSON.stringify(row)).not.toContain(code.replaceAll("-", ""));
  });

  it("replaces a lost card: the old code stops working", async () => {
    const device = new FakeDevice();
    await device.register();
    const lost = cardCode();
    await send(manifest(device.serial, lost, { issued_at: Math.floor(Date.now() / 1000) - 60 }));
    const fresh = cardCode();
    expect(await send(manifest(device.serial, fresh))).toMatchObject({ status: 201, body: { replaced: true } });

    const user = await createUser();
    expect(await claimByCard(user.id, lost)).toMatchObject({ ok: false });
    expect(await claimByCard(user.id, fresh)).toMatchObject({ ok: true });
  });

  it("refuses an older manifest, so a captured one cannot bring an old code back", async () => {
    const serial = "SC-REPLAY0001";
    const older = manifest(serial, cardCode(), { issued_at: Math.floor(Date.now() / 1000) - 120 });
    const newer = manifest(serial, cardCode());
    expect((await send(newer)).status).toBe(201);
    expect((await send(older)).status).toBe(409);
  });

  it("refuses anything not signed with the owner's key", async () => {
    const stranger = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    expect((await send(manifest("SC-FORGED0001", cardCode()), { key: stranger })).status).toBe(400);
    expect((await send(manifest("SC-FORGED0002", cardCode()), { signature: "" })).status).toBe(400);
  });

  it("refuses a card made for another server", async () => {
    const reply = await send(manifest("SC-ELSEWHERE1", cardCode()), { origin: "https://production.example.test" });
    expect(reply.status).toBe(400);
    expect(String(reply.body.error)).toMatch(/not this server/);
  });

  it("refuses a manifest that is not fresh", async () => {
    const stale = manifest("SC-STALE00001", cardCode(), { issued_at: Math.floor(Date.now() / 1000) - 3600 });
    expect((await send(stale)).status).toBe(400);
  });

  it("refuses a manifest with fields it does not know, or for another purpose", async () => {
    expect((await send(manifest("SC-EXTRA00001", cardCode(), { household: "x" }))).status).toBe(400);
    expect((await send(manifest("SC-PURPOSE001", cardCode(), { purpose: "firmware" }))).status).toBe(400);
    expect((await send("not json")).status).toBe(400);
  });

  it("can open a short re-key window, for a device that lost its key", async () => {
    const device = new FakeDevice();
    await device.register();
    expect((await new FakeDevice(device.serial).register()).status).toBe(409);
    await send(manifest(device.serial, cardCode(), { allow_rekey: true }));
    expect((await new FakeDevice(device.serial).register()).status).toBe(200);
  });
});
