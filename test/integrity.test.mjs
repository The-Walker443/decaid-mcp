// Findings of the tablet test of 6 Dec 2026: photos verified in full before
// writing (structure, optional SHA-256), archived beans and batches, notes in
// list_beans, and a missing machine state.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { I, setup, fixture, shotFixtures, FIXTURES } from "./load.mjs";

const BEAN = fixture("beans.json")[0];
const writes = (s) => s.decaid.calls.filter((c) => c.method !== "GET" && !c.path.includes("scale-probe"));
const file = (name) => fs.readFileSync(path.join(FIXTURES, "images", name));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const JPEG = file("bag-480x360.jpg");
const B64 = JPEG.toString("base64");
const MID = Math.floor((B64.length * 0.6) / 4) * 4;

function png(chunks) {
  const out = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  for (const [type, data] of chunks) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
    out.push(len, Buffer.from(type), data, crc);
  }
  return Buffer.concat(out);
}
const IHDR = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
const PNG_1 = png([["IHDR", IHDR], ["IDAT", zlib.deflateSync(Buffer.from([0, 255, 0, 0]))], ["IEND", Buffer.alloc(0)]]);

test("sha256Hex matches node's SHA-256 across padding boundaries", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 5785]) {
    const buf = crypto.randomBytes(n);
    assert.equal(I.runSync(I.sha256Hex(new Uint8Array(buf))), sha(buf), `length ${n}`);
  }
});

test("the whole image is decoded and its structure walked", () => {
  assert.deepEqual(Buffer.from(I.runSync(I.decodeBase64(B64))), JPEG);
  assert.equal(I.runSync(I.verifyImage(B64, "image/jpeg", null)), null);
  assert.equal(I.runSync(I.verifyImage(PNG_1.toString("base64"), "image/png", null)), null);
  assert.equal(I.runSync(I.verifyImage("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "image/webp", null)), null);
  const reject = (data, mime, re) => assert.throws(() => I.runSync(I.verifyImage(data, mime, null)), re);
  reject(B64.slice(0, MID), "image/jpeg", /ends without JPEG's end marker/);
  const badPng = Buffer.from(PNG_1); badPng[40] ^= 1;
  reject(badPng.toString("base64"), "image/png", /fails its checksum/);
  reject(PNG_1.subarray(0, PNG_1.length - 12).toString("base64"), "image/png", /without PNG's IEND/);
  const webp = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
  reject(Buffer.concat([webp, Buffer.alloc(3)]).toString("base64"), "image/webp", /WebP says 34 bytes, it has 37/);
});

test("image_sha256: the photo is written only when its bytes match", async () => {
  const s = setup();
  const ok = await s.call("set_bean_appearance", { id: BEAN.id, image: B64, image_sha256: sha(JPEG).toUpperCase() });
  assert.equal(ok.isError, false, ok.text);
  assert.equal(ok.data.photo.verified, "structure and sha256");
  assert.equal(writes(s).length, 1);

  // Four characters more, still valid base64 and a valid JPEG structure:
  // only the hash shows it.
  const altered = B64.slice(0, MID) + "AAAA" + B64.slice(MID);
  const loose = await s.call("set_bean_appearance", { id: BEAN.id, image: altered });
  assert.equal(loose.isError, false, "structure alone cannot see an aligned insertion");
  const caught = await s.call("set_bean_appearance", { id: BEAN.id, image: altered, image_sha256: sha(JPEG) });
  assert.equal(caught.isError, true);
  assert.match(caught.text, /altered on the way: its SHA-256 is [0-9a-f]{64}, not/);
  assert.equal(writes(s).length, 2, "nothing written for the mismatch");
});

test("a cut-off photo is refused before anything is written", async () => {
  const s = setup();
  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: B64.slice(0, MID) });
  assert.equal(r.isError, true);
  assert.match(r.text, /damaged or was altered on the way: it ends without JPEG's end marker/);
  assert.equal(writes(s).length, 0);
});

test("image_sha256 arguments are checked", async () => {
  const s = setup();
  assert.match((await s.call("set_bean_appearance", { id: BEAN.id, image: B64, image_sha256: "abc" })).text, /64 hex characters/);
  assert.match((await s.call("set_bean_appearance", { id: BEAN.id, display_name: "X", image_sha256: sha(JPEG) })).text, /send image as well/);
  assert.equal(writes(s).length, 0);
});

test("a long photo without a hash is written with a warning", async () => {
  const s = setup();
  const big = file("bag-1200x900.jpg").toString("base64");
  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: big });
  assert.equal(r.isError, false, r.text);
  assert.ok(r.data.warnings.some((w) => /pass image_sha256/.test(w)));
  const hashed = await s.call("set_bean_appearance", { id: BEAN.id, image: big, image_sha256: sha(file("bag-1200x900.jpg")) });
  assert.ok(!hashed.data.warnings.some((w) => /pass image_sha256/.test(w)));
});

test("verification runs in slices", async () => {
  const s = setup();
  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: file("bag-1200x900.jpg").toString("base64"), image_sha256: sha(file("bag-1200x900.jpg")) });
  assert.equal(r.isError, false, r.text);
  assert.ok(s.pauses.length >= 20, `expected many pauses, got ${s.pauses.length}`);
});

test("archived beans: hidden by default, shown with include_archived, flagged by get_batch", async () => {
  const s = setup();
  const batch = [...s.decaid.store.batches.values()].find((b) => b.beanId === BEAN.id && !b.archived);
  s.decaid.store.beans.get(BEAN.id).archived = true;
  const plain = (await s.call("list_beans")).data.beans;
  assert.equal(plain.find((b) => b.id === BEAN.id), undefined);
  const all = (await s.call("list_beans", { include_archived: true })).data.beans;
  const entry = all.find((b) => b.id === BEAN.id);
  assert.equal(entry.archived, true);
  assert.ok(entry.batches.some((b) => b.id === batch.id));
  const g = await s.call("get_batch", { id: batch.id });
  assert.equal(g.isError, false, g.text);
  assert.equal(g.data.bean.archived, true);
  assert.match(g.data.notices[0], /The bean is archived/);
  delete s.decaid.store.beans.get(BEAN.id).archived;
  assert.equal((await s.call("get_batch", { id: batch.id })).data.notices, undefined);
});

test("list_beans carries bean and batch notes, shortened", async () => {
  const s = setup();
  const batch = [...s.decaid.store.batches.values()].find((b) => b.beanId === BEAN.id && !b.archived);
  s.decaid.store.beans.get(BEAN.id).notes = "x".repeat(300);
  batch.notes = "frisch geöffnet";
  const entry = (await s.call("list_beans")).data.beans.find((b) => b.id === BEAN.id);
  assert.equal(entry.notes, `${"x".repeat(200)}...`);
  assert.equal(entry.batches.find((b) => b.id === batch.id).notes, "frisch geöffnet");
});

test("no machine state: status says why, and nothing is held back", async () => {
  const s = setup({ machine: () => [404, { error: "no machine connected" }] });
  const st = await s.call("status");
  assert.equal(st.data.machine.state, null);
  assert.equal(st.data.machine.busy, false);
  assert.match(st.data.machine.note, /no connection to the machine/);
  const shot = await s.call("get_shot", { id: shotFixtures()[0].shot.id });
  assert.equal(shot.isError, false, shot.text);
});
