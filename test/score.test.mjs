// Offline: the scorer reads the committed run and returns the published numbers; an empty log fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { score } from "../scripts/score.mjs";

test("the committed run scores to the published numbers", () => {
  const N = score(new URL("../run", import.meta.url).pathname);
  assert.equal(N.cycles, 21);
  assert.equal(N.paid_answers, 97);
  assert.equal(N.distinct_receipts, 97);
  assert.equal(N.spent_uusdc, 970000);
  assert.equal(N.checkable, 95);
  assert.equal(N.rejected, 15);
  assert.equal(N.budget_skips, 9);
  assert.equal(N.alerts, 2);
  assert.equal(N.notify_files.length, 2);
  assert.equal(N.gaps.length, 1);
});

test("an empty log is a failure, not zero", () => {
  const d = mkdtempSync(join(tmpdir(), "tw-"));
  try {
    writeFileSync(join(d, "log.jsonl"), ""); writeFileSync(join(d, "runline.log"), ""); writeFileSync(join(d, "config.json"), "{}"); mkdirSync(join(d, "notify"));
    assert.throws(() => score(d), /empty log/);
  } finally { rmSync(d, { recursive: true }); }
});
