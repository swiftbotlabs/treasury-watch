// Offline: the recorded overnight run, replayed through the same cycle() code, must reproduce every logged decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { replayLog } from "../src/replay.mjs";

process.env.GG_NO_RPC = "1";
const run = new URL("../run/", import.meta.url).pathname;
const rows = readFileSync(run + "log.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const cfg = JSON.parse(readFileSync(run + "config.json", "utf8"));

test("all logged cycles replay to the same decisions", async () => {
  assert.ok(rows.length >= 21, "log must not be empty");
  const res = await replayLog(rows, cfg);
  assert.equal(res.length, rows.length);
  assert.deepEqual(res.filter((r) => !r.same).map((r) => `${r.at}: ${r.diff}`), []);
  const alerts = res.flatMap((r) => r.out.notifications);
  assert.equal(alerts.length, 2);
  assert.match(alerts[0], /^SOL moved \+2\.74%/);
});

test("positive control: a looser day budget no longer matches the logged budget stops", async () => {
  const res = await replayLog(rows, { ...cfg, budget: { ...cfg.budget, perDayUusdc: 5_000_000 } });
  assert.ok(res.some((r) => !r.same && r.diff.includes("skipped")), "the day cap must be what stopped the 9 buys");
});

test("positive control: a 100% price tolerance would have accepted the wrong BTC price", async () => {
  const res = await replayLog(rows, { ...cfg, thresholds: { ...cfg.thresholds, priceAgreePct: 100 } });
  const c = res.find((r) => r.at.startsWith("2026-11-30T20:06"));
  assert.equal(c.same, false);
  assert.equal(c.out.rejected.length, 0);
});
