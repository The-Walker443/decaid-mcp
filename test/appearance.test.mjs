// Beanie's coffee appearance (bean.extras.beanie): name, icon, photo.
// Image checks, Beanie's mode switches, extras merge, legacy batch values,
// read-back without echoing the image, list_beans, the busy guard.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { I, setup, fixture, FIXTURES } from "./load.mjs";

const BEAN = fixture("beans.json")[0];
const writes = (s) => s.decaid.calls.filter((c) => c.method !== "GET" && !c.path.includes("scale-probe"));
const jpeg = (name) => fs.readFileSync(path.join(FIXTURES, "images", name)).toString("base64");
const JPEG_480 = jpeg("bag-480x360.jpg");
const JPEG_1200 = jpeg("bag-1200x900.jpg");
// 1x1 lossless WebP.
const WEBP_1 = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
// A PNG of random pixels: does not compress, so its size is predictable.
function noisePng(w, h) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let i = 0; i < raw.length; i++) raw[i] = i % (w * 3 + 1) === 0 ? 0 : (Math.random() * 256) | 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}

test("a JPEG photo is stored as Beanie stores it, other extras keys survive, and nothing echoes the image", async () => {
  const s = setup();
  s.decaid.store.beans.get(BEAN.id).extras = { otherApp: { keep: 1 } };
  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: `data:image/jpeg;base64,${JPEG_480}` });
  assert.equal(r.isError, false, r.text);
  const w = writes(s);
  assert.equal(w.length, 1);
  assert.deepEqual(w[0], {
    method: "PUT", path: `/api/v1/beans/${BEAN.id}`,
    body: { extras: { otherApp: { keep: 1 }, beanie: { displayName: null, icon: null, image: `data:image/jpeg;base64,${JPEG_480}`, appearanceMode: "photo" } } },
  });
  assert.deepEqual(r.data.changed.sort(), ["appearanceMode", "image"]);
  assert.deepEqual(r.data.not_taken, []);
  assert.deepEqual(r.data.photo, { mime: "image/jpeg", bytes: 5785, chars: 23 + JPEG_480.length, width: 480, height: 360, verified: "structure" });
  assert.deepEqual(r.data.after.image, { mime: "image/jpeg", chars: 23 + JPEG_480.length });
  assert.equal(r.data.warnings, undefined);
  assert.deepEqual(r.data.appearance, { photo: "shown" });
  assert.ok(JSON.stringify(r.data).length < 1500, "the result must not carry the image");

  const beans = (await s.call("list_beans")).data.beans;
  assert.deepEqual(beans.find((b) => b.id === BEAN.id).appearance, { photo: "shown" });
  assert.equal(beans.filter((b) => b.appearance).length, 1);
});

test("bare base64, line breaks and image/jpg are accepted; the type comes from the bytes", async () => {
  const s = setup();
  const wrapped = JPEG_480.replace(/(.{76})/g, "$1\n");
  assert.equal((await s.call("set_bean_appearance", { id: BEAN.id, image: wrapped })).isError, false);
  assert.equal(s.decaid.store.beans.get(BEAN.id).extras.beanie.image, `data:image/jpeg;base64,${JPEG_480}`);
  assert.equal((await s.call("set_bean_appearance", { id: BEAN.id, image: `data:image/jpg;base64,${JPEG_480}` })).isError, false);
  const webp = await s.call("set_bean_appearance", { id: BEAN.id, image: WEBP_1 });
  assert.deepEqual(webp.data.photo, { mime: "image/webp", bytes: 34, chars: 23 + WEBP_1.length, width: 1, height: 1, verified: "structure" });
});

test("broken or foreign images are refused before anything is written", async () => {
  const s = setup();
  const cases = [
    [`data:image/png;base64,${JPEG_480}`, /declared as image\/png but its bytes are image\/jpeg/],
    [`data:image/gif;base64,${JPEG_480}`, /image\/gif is not supported/],
    ["data:image/jpeg,rawtext", /must be base64-encoded/],
    [JPEG_480.slice(0, 200) + "*" + JPEG_480.slice(201), /not base64/],
    [JPEG_480.slice(0, -1), /not complete base64|padding/],
    [Buffer.from("just some text, no picture").toString("base64"), /not a JPEG, PNG or WebP/],
    ["", /data: URL .* or base64 text is expected/],
    [42, /data: URL .* or base64 text is expected/],
  ];
  for (const [image, re] of cases) {
    const r = await s.call("set_bean_appearance", { id: BEAN.id, image });
    assert.equal(r.isError, true, String(image).slice(0, 40));
    assert.match(r.text, re);
  }
  assert.equal(writes(s).length, 0);
});

test("size: Beanie's 150,000-character limit, with a shrink hint; a large but small-enough photo only warns", async () => {
  const s = setup();
  const big = await s.call("set_bean_appearance", { id: BEAN.id, image: JPEG_1200 });
  assert.equal(big.isError, false, big.text);
  assert.match(big.data.warnings[0], /1200x900 px; Beanie's own thumbnails are at most 480 px/);

  const over = noisePng(200, 200);
  assert.ok(over.length > I.MAX_IMAGE_CHARS && over.length < I.MAX_IMAGE_CHARS * 1.5, String(over.length));
  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: over });
  assert.match(r.text, /characters as a data URL, Beanie keeps at most 150000 - shrink it to about 320 px/);
  const huge = await s.call("set_bean_appearance", { id: BEAN.id, image: "A".repeat(300000) });
  assert.match(huge.text, /300000 characters, Beanie keeps at most 150000/);
  assert.equal(writes(s).length, 1);
});

test("the image is checked in pieces, with a pause between them", async () => {
  const s = setup();
  const image = noisePng(120, 120); // ~58,000 characters: two pieces
  const pausesBefore = s.pauses.length;
  assert.equal((await s.call("set_bean_appearance", { id: BEAN.id, image })).isError, false);
  const pieces = Math.ceil(image.length / 30000);
  assert.ok(s.pauses.length - pausesBefore >= pieces + 1, `${s.pauses.length - pausesBefore} pauses for ${pieces} pieces`);
  const timing = s.state.lastCalls.set_bean_appearance;
  assert.ok("image check" in timing.stage_max_ms && "image header" in timing.stage_max_ms, JSON.stringify(timing.stage_max_ms));
});

test("headers: PNG, WebP and JPEG dimensions", () => {
  const png = noisePng(37, 21);
  assert.deepEqual(I.sniffImage(I.base64Head(png, 64)), { mime: "image/png", width: 37, height: 21 });
  assert.deepEqual(I.sniffImage(I.base64Head(WEBP_1, 64)), { mime: "image/webp", width: 1, height: 1 });
  assert.deepEqual(I.sniffImage(I.base64Head(JPEG_1200, 8192)), { mime: "image/jpeg", width: 1200, height: 900 });
  assert.deepEqual(I.base64Head(Buffer.from([1, 2, 3, 4, 5]).toString("base64"), 64), [1, 2, 3, 4, 5]);
  assert.equal(I.sniffImage([0x47, 0x49, 0x46, 0x38]), null);
});

test("Beanie's mode switches: icon keeps the photo, photo needs one, removing it shows the icon", async () => {
  const s = setup();
  const bean = () => s.decaid.store.beans.get(BEAN.id).extras.beanie;
  assert.match((await s.call("set_bean_appearance", { id: BEAN.id, mode: "photo" })).text, /no saved photo - send image as well/);

  await s.call("set_bean_appearance", { id: BEAN.id, image: JPEG_480, display_name: "  Morning blend  " });
  assert.equal(bean().displayName, "Morning blend");

  const icon = await s.call("set_bean_appearance", { id: BEAN.id, icon: "leaf" });
  assert.equal(icon.isError, false, icon.text);
  assert.deepEqual(icon.data.changed.sort(), ["appearanceMode", "icon"]);
  assert.equal(bean().image, `data:image/jpeg;base64,${JPEG_480}`);
  assert.deepEqual(icon.data.appearance, { display_name: "Morning blend", icon: "leaf", photo: "saved, icon shown" });

  const back = await s.call("set_bean_appearance", { id: BEAN.id, mode: "photo" });
  assert.deepEqual(back.data.appearance, { display_name: "Morning blend", icon: "leaf", photo: "shown" });

  const removed = await s.call("set_bean_appearance", { id: BEAN.id, image: null, display_name: "" });
  assert.equal(removed.isError, false, removed.text);
  assert.deepEqual(bean(), { displayName: null, icon: "leaf", image: null, appearanceMode: "icon" });
  assert.equal(removed.data.before.image.mime, "image/jpeg");
  assert.equal(removed.data.after.image, null);

  // An explicit mode wins over the switch an icon choice implies.
  await s.call("set_bean_appearance", { id: BEAN.id, image: JPEG_480 });
  await s.call("set_bean_appearance", { id: BEAN.id, icon: null, mode: "photo" });
  assert.equal(bean().appearanceMode, "photo");
  assert.equal(bean().icon, null);
});

test("argument checks are collected; nothing to change is refused", async () => {
  const s = setup();
  const r = await s.call("set_bean_appearance", { id: BEAN.id, icon: "unicorn", mode: "both", display_name: "x".repeat(101) });
  assert.match(r.text, /icon: "unicorn" is not one of Beanie's icons \(bean, coffee/);
  assert.match(r.text, /mode: "icon" or "photo" is expected/);
  assert.match(r.text, /display_name: 101 characters, at most 100/);
  assert.match((await s.call("set_bean_appearance", { id: BEAN.id })).text, /Nothing to change/);
  assert.match((await s.call("set_bean_appearance", { id: "00000000-0000-4000-8000-00000000ffff", icon: "sun" })).text, /not found/);
  assert.equal(writes(s).length, 0);
});

test("an older batch-level appearance is the fallback, and writing moves it onto the bean", async () => {
  const s = setup();
  const batch = fixture("bean-batches.json").find((b) => b.beanId === BEAN.id);
  s.decaid.store.batches.get(batch.id).extras = { beanie: { displayName: "Old label", icon: "moon", shortcutLabel: "Old" } };
  const listed = (await s.call("list_beans")).data.beans.find((b) => b.id === BEAN.id);
  assert.deepEqual(listed.appearance, { display_name: "Old label", icon: "moon" });

  const r = await s.call("set_bean_appearance", { id: BEAN.id, image: JPEG_480 });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(s.decaid.store.beans.get(BEAN.id).extras.beanie, {
    displayName: "Old label", icon: "moon", image: `data:image/jpeg;base64,${JPEG_480}`, appearanceMode: "photo",
  });
});

test("refused while the machine is busy; update_bean does not take extras", async () => {
  const busy = setup({ machine: { state: { state: "espresso", substate: "pouring" } } });
  assert.match((await busy.call("set_bean_appearance", { id: BEAN.id, icon: "sun" })).text, /machine is busy \(espresso\)/);
  assert.equal(writes(busy).length, 0);

  const s = setup();
  const r = await s.call("update_bean", { id: BEAN.id, fields: { extras: { beanie: {} } } });
  assert.match(r.text, /extras: not writable - Name, icon and photo go through set_bean_appearance/);
  // A normal update_bean keeps the appearance (Decaid patch-merges top-level fields).
  await s.call("set_bean_appearance", { id: BEAN.id, icon: "sun" });
  await s.call("update_bean", { id: BEAN.id, fields: { notes: "PROBE" } });
  assert.equal(s.decaid.store.beans.get(BEAN.id).extras.beanie.icon, "sun");
});
