// Profiles: listing, reading, selecting (with the upload watch), cloning and
// changing - after decentespresso-mcp, against a fake Decaid with the
// behaviour measured there (T37 content ids, T39 duplicate POST, T47 upload).
// Fixture: real profile records from a tablet (Decaid 0.9.3).

import { test } from "node:test";
import assert from "node:assert/strict";
import { I, setup, fixture, shotFixtures } from "./load.mjs";

const RECORDS = fixture("profiles.json");
const rec = (id) => RECORDS.find((r) => r.id === id);
const D_FLOW_DEFAULT = "profile:59036f8846b1ed3b4255";
const BLOOMING = "profile:7438cb7266f60558b48f";
const PRESSURE = "profile:f1b836e535b0b57f44a2";
const CLEANING = "profile:d497504d1363b7e568d0";
const D_FLOW = "profile:198546fc983546de03b7"; // own, visible, Streamline brewTemperature 90.5
const SIDAMO = "profile:275a4cb889bbca6093d3"; // made by decentespresso-mcp
const CC_DECAF = "profile:f15dfa8c3d9ea7dc923e"; // own, tuned on the tablet
const BEAN = fixture("beans.json")[0];
const writes = (s) => s.decaid.calls.filter((c) => c.method !== "GET" && !c.path.includes("scale-probe"));

test("resolveProfile: id, title preferring the visible record, never a deleted one", () => {
  assert.equal(I.resolveProfile(RECORDS, D_FLOW).id, D_FLOW);
  assert.equal(I.resolveProfile(RECORDS, "d-flow").id, D_FLOW, "the hidden older D-Flow is passed over");
  assert.throws(() => I.resolveProfile(RECORDS, "Default"), /names 2 profiles .* use the id/);
  assert.throws(() => I.resolveProfile(RECORDS, "Coffee Circle – Yirga Santos Decaf"), /nothing on the tablet is called/);
  assert.throws(() => I.resolveProfile(RECORDS, "profile:d4b9ded71006c7d298f8"), /nothing on the tablet/);
});

test("applyProfileOverrides: temperature shifts the curve, setpoint on the main step, limits", () => {
  const t = I.applyProfileOverrides(rec(D_FLOW).profile, { temperature_c: 90 });
  assert.deepEqual(t.profile.steps.map((s) => s.temperature), [90.5, 90, 90]);
  assert.deepEqual(t.changes.temperature_c, { before: 88, after: 90, curve_shifted_by: 2 });
  assert.deepEqual(rec(D_FLOW).profile.steps.map((s) => s.temperature), [88.5, 88, 88], "the original is untouched");

  const p = I.applyProfileOverrides(rec(PRESSURE).profile, { main_setpoint: 7, target_weight_g: 40 });
  assert.equal(p.profile.steps.at(-1).pressure, 7);
  assert.deepEqual(p.changes.main_setpoint, { step: "decline", unit: "bar", before: 6, after: 7 });
  assert.equal(p.profile.target_weight, 40);

  assert.throws(() => I.applyProfileOverrides(rec(BLOOMING).profile, { temperature_c: 92 }), /temperature curve with no step that is both last and longest/);
  assert.throws(() => I.applyProfileOverrides(rec(BLOOMING).profile, { main_setpoint: 2 }), /cannot be said without guessing/);
  assert.throws(() => I.applyProfileOverrides(rec(D_FLOW).profile, { main_setpoint: 9 }), /main_setpoint: 9 ml\/s is outside 0.1-8 ml\/s/);
  assert.throws(() => I.applyProfileOverrides(rec(D_FLOW).profile, { temperature_c: 96 }), /shifting the curve by \+8 °C puts Filling 96.5 outside 80-96 °C/);
  assert.throws(() => I.applyProfileOverrides(rec(CLEANING).profile, { temperature_c: 79 }), /79 °C is outside 80-96 °C/);
  assert.throws(() => I.applyProfileOverrides(rec(D_FLOW).profile, { preinfusion: 3, temperature_c: true }), /preinfusion: not changeable here.*temperature_c: a number is expected/);
  assert.throws(() => I.applyProfileOverrides(rec(D_FLOW).profile, {}), /at least one of/);
});

test("profileMetadataFor: skin values travel, bundled bookkeeping does not, brew temperature follows", () => {
  assert.deepEqual(I.profileMetadataFor(rec(D_FLOW).metadata, { temperature_c: { after: 92 } }, { createdBy: "decaid-mcp" }), { brewTemperature: 92, createdBy: "decaid-mcp" });
  assert.deepEqual(I.profileMetadataFor(rec(D_FLOW_DEFAULT).metadata, {}, { createdBy: "decaid-mcp" }), { createdBy: "decaid-mcp" });
});

test("uploadOutcome reads only log lines after the PUT", () => {
  const log = ["[main] 2026-09-30 12:00:03.000001 INFO DE1 - mmr write: tankTemp", "[main] 2026-09-30 12:00:02.000001 INFO Webservice - PUT /api/v1/workflow", "[main] 2026-09-30 12:00:01.000001 INFO DE1 - mmr write: tankTemp"].join("\n");
  assert.equal(I.uploadOutcome(log, "2026-09-30 12:00:02.000001"), "confirmed");
  assert.equal(I.uploadOutcome(log, "2026-09-30 12:00:03.000001"), null);
  assert.equal(I.uploadOutcome("[main] 2026-09-30 12:00:05.000001 WARNING DE1 - setProfile failed", "2026-09-30 12:00:02.000001"), "failed_retrying");
});

test("list_profiles: own first, running marked, filters; deleted never", async () => {
  const s = setup();
  s.decaid.store.workflow.profile = structuredClone(rec(CC_DECAF).profile);
  const r = await s.call("list_profiles");
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(r.data.running, { title: "D-Flow cc Decaf", id: CC_DECAF, stored: true });
  const ids = r.data.profiles.map((p) => p.id);
  assert.ok(ids.indexOf(D_FLOW) < ids.indexOf(D_FLOW_DEFAULT), "own profiles before bundled ones");
  assert.equal(r.data.profiles.find((p) => p.id === SIDAMO).made_here, true);
  assert.equal(r.data.profiles.find((p) => p.id === CLEANING).beverage_type, "cleaning");
  assert.equal(r.data.profiles.find((p) => p.id === CC_DECAF).running, true);
  assert.ok(!ids.includes("profile:b7a51c7fb9d1a6284e2f"), "hidden only on request");
  assert.ok(!ids.includes("profile:d4b9ded71006c7d298f8"), "deleted never");
  assert.deepEqual(r.data.counts, { own: 4, bundled: 5 });

  const own = await s.call("list_profiles", { include_defaults: false, include_hidden: true });
  assert.ok(own.data.profiles.every((p) => !p.default));
  assert.ok(own.data.profiles.some((p) => p.visibility === "hidden"));
  assert.deepEqual((await s.call("list_profiles", { search: "flow /" })).data.profiles.map((p) => p.id), [D_FLOW_DEFAULT]);
});

test("get_profile: by title, the running one, a shot's; and what can be tuned", async () => {
  const s = setup();
  const r = await s.call("get_profile", { profile: "D-Flow" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.id, D_FLOW);
  assert.deepEqual(r.data.skin_values, { brewTemperature: 90.5 });
  assert.deepEqual(r.data.tunable, { temperature: { anchored_on: "Pouring", value: 88 }, main_step: { name: "Pouring", pump: "flow", value: 1.7 }, target_weight_g: 50 });
  assert.equal(r.data.profile.steps.length, 3);
  assert.equal((await s.call("get_profile", { profile: "Blooming Espresso" })).data.tunable.main_step, null);

  s.decaid.store.workflow.profile = structuredClone(rec(SIDAMO).profile);
  const run = await s.call("get_profile", { running: true });
  assert.equal(run.data.id, SIDAMO);
  assert.equal(run.data.made_here, true);

  const shot = shotFixtures()[0].shot;
  const fromShot = await s.call("get_profile", { shot_id: shot.id });
  assert.equal(fromShot.isError, false, fromShot.text);
  assert.equal(fromShot.data.profile.title, shot.workflow.profile.title);
  assert.equal(typeof fromShot.data.stored, "boolean");

  assert.match((await s.call("get_profile", {})).text, /exactly one/);
  assert.match((await s.call("get_profile", { profile: "D-Flow", running: true })).text, /exactly one/);
});

test("set_workflow selects a profile, copies it whole and confirms the upload", async () => {
  const s = setup();
  const r = await s.call("set_workflow", { profile: "Coffee Circle – Sidamo" });
  assert.equal(r.isError, false, r.text);
  const put = writes(s).find((c) => c.path === "/api/v1/workflow");
  assert.deepEqual(put.body, { profile: rec(SIDAMO).profile });
  assert.deepEqual(r.data.profile.selected, { id: SIDAMO, title: "Coffee Circle – Sidamo" });
  assert.equal(r.data.profile.outcome, "changed");
  assert.deepEqual(r.data.machine, { upload: "confirmed", seconds: 0.5 });
  assert.equal(r.data.warnings, undefined, "36 g in the profile and in the workflow");

  const again = await s.call("set_workflow", { profile: SIDAMO });
  assert.equal(again.data.profile.outcome, "unchanged");
  assert.equal(again.data.machine, undefined);
  assert.equal(writes(s).length, 1, "the same profile is not sent again");
});

test("set_workflow with fields and a profile in one call; the yield is pointed out, not changed", async () => {
  const s = setup();
  const r = await s.call("set_workflow", { profile: "D-Flow", fields: { grinderSetting: "3.1" } });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(writes(s)[0].body.context, { grinderSetting: "3.1" });
  assert.deepEqual(r.data.changed, ["grinderSetting"]);
  assert.match(r.data.warnings[0], /proposes 50 g as the yield; the workflow stops at 36 g/);
  assert.equal(s.decaid.store.workflow.context.targetYield, 36);
  const both = await s.call("set_workflow", { profile: "Coffee Circle – Sidamo", fields: { targetYield: 40 } });
  assert.equal(both.data.warnings, undefined, "a yield given in the same call is the answer");
});

test("upload watch: DE1 off, failed upload, no confirmation", async () => {
  const off = setup({ de1: "disconnected" });
  assert.equal((await off.call("set_workflow", { profile: SIDAMO })).data.machine.upload, "pending_connection");
  const fail = setup({ upload: "fail" });
  assert.equal((await fail.call("set_workflow", { profile: SIDAMO })).data.machine.upload, "failed_retrying");
  const silent = setup({ upload: "silent" });
  const r = await silent.call("set_workflow", { profile: SIDAMO });
  assert.equal(r.data.machine.upload, "unconfirmed");
  assert.match(r.data.machine.note, /Do not start the shot/);
  assert.equal(silent.pauses.filter((ms) => ms === 500).length, 12, "six seconds of patience, as timers");
});

test("set_workflow profile: cleaning warns, unknown and in-fields are refused, busy refuses", async () => {
  const s = setup();
  const c = await s.call("set_workflow", { profile: "Cleaning/Forward Flush x5" });
  assert.match(c.data.warnings.join(" "), /cleaning profile: Decaid stores no shot/);
  assert.match((await s.call("set_workflow", { profile: "Nope" })).text, /profile: nothing on the tablet is called "Nope"/);
  assert.match((await s.call("set_workflow", { fields: { profileId: D_FLOW } })).text, /set_workflow's profile argument/);
  assert.match((await s.call("set_workflow", {})).text, /fields or profile is expected/);
  const busy = setup({ machine: { state: { state: "espresso", substate: "pouring" } } });
  assert.match((await busy.call("set_workflow", { profile: SIDAMO })).text, /busy/);
  assert.equal(writes(busy).length, 0);
});

test("clone_profile: a tuned copy named after the bean, with lineage and the skin's values", async () => {
  const s = setup();
  const r = await s.call("clone_profile", { source: "D-Flow", overrides: { temperature_c: 92 }, bean_id: BEAN.id });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.title, "Roaster 1 – Bean 2");
  assert.deepEqual(r.data.source, { id: D_FLOW, title: "D-Flow" });
  assert.deepEqual(r.data.changes.temperature_c, { before: 88, after: 92, curve_shifted_by: 4 });
  assert.deepEqual(r.data.not_taken, []);
  const post = writes(s).find((c) => c.path === "/api/v1/profiles");
  assert.equal(post.body.parentId, D_FLOW);
  assert.deepEqual(post.body.metadata, { brewTemperature: 92, createdBy: "decaid-mcp", clonedFrom: D_FLOW });
  const created = s.decaid.store.profiles.get(r.data.id);
  assert.deepEqual(created.profile.steps.map((x) => x.temperature), [92.5, 92, 92]);
  assert.equal(s.decaid.store.profiles.get(D_FLOW).profile.steps[0].temperature, 88.5, "the source is untouched");

  const listed = await s.call("list_profiles", { search: "Roaster 1" });
  assert.equal(listed.data.profiles[0].made_here, true);
});

test("clone_profile refuses a taken title, a copy that brews like an existing profile, and missing names", async () => {
  const s = setup();
  assert.match((await s.call("clone_profile", { source: "D-Flow", overrides: { temperature_c: 92 }, title: "d-flow" })).text, /already taken - try "d-flow \(2\)"/);
  // D-Flow / default runs 88 °C throughout: "88" brews exactly like it.
  assert.match((await s.call("clone_profile", { source: D_FLOW_DEFAULT, overrides: { temperature_c: 88 }, title: "Same" })).text, /already exists: "D-Flow \/ default"/);
  assert.match((await s.call("clone_profile", { source: "D-Flow", overrides: { temperature_c: 92 } })).text, /give a title, or a bean_id/);
  assert.equal(writes(s).length, 0);
});

test("update_profile: bundled never, foreign only when named, ids move, the running version is pointed out", async () => {
  const s = setup();
  assert.match((await s.call("update_profile", { profile: D_FLOW_DEFAULT, overrides: { temperature_c: 90 } })).text, /bundled profiles.*clone_profile/);
  assert.match((await s.call("update_profile", { profile: CC_DECAF, overrides: { temperature_c: 90 } })).text, /allow_foreign: true/);
  assert.equal(writes(s).length, 0);

  s.decaid.store.workflow.profile = structuredClone(rec(SIDAMO).profile);
  const r = await s.call("update_profile", { profile: "Coffee Circle – Sidamo", overrides: { main_setpoint: 2.0 } });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.previous_id, SIDAMO);
  assert.notEqual(r.data.id, SIDAMO);
  assert.deepEqual(r.data.changes.main_setpoint, { step: "Pouring", unit: "ml/s", before: 1.7, after: 2 });
  assert.equal(s.decaid.store.profiles.has(SIDAMO), false, "Decaid replaced the record");
  assert.match(r.data.workflow, /still runs the previous version/);

  const foreign = await s.call("update_profile", { profile: CC_DECAF, overrides: { temperature_c: 90 }, allow_foreign: true });
  assert.equal(foreign.isError, false, foreign.text);
  assert.equal(foreign.data.workflow, undefined);
  // D-Flow has a Streamline brew temperature; it follows the change.
  const dflow = await s.call("update_profile", { profile: D_FLOW, overrides: { temperature_c: 89 }, allow_foreign: true });
  assert.equal(s.decaid.store.profiles.get(dflow.data.id).metadata.brewTemperature, 89);
});

test("update_profile refuses a change that would collide with another profile", async () => {
  const s = setup();
  // Sidamo is given D-Flow's content with another pour flow; setting the flow back would make it D-Flow.
  s.decaid.store.profiles.get(SIDAMO).profile = structuredClone(rec(D_FLOW).profile);
  s.decaid.store.profiles.get(SIDAMO).profile.title = "Coffee Circle – Sidamo";
  s.decaid.store.profiles.get(SIDAMO).profile.steps[2].flow = 1.9;
  const r = await s.call("update_profile", { profile: SIDAMO, overrides: { main_setpoint: 1.7 } });
  assert.match(r.text, /"D-Flow" \(profile:198546fc983546de03b7\) already brews exactly like that/);
});
