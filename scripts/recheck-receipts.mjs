#!/usr/bin/env node
// Re-check every receipt in run/log.jsonl on the Telegraph node, read-only (no wallet, no key, no payment):
//   GET <node>/v1/blocks/<epoch_id>/deliveries/<receipt_hash>
// SETTLED = the epoch's block lists the delivery with the same Intent and amount;
// PENDING = that epoch's block is not recorded yet; MISMATCH = the node's delivery differs from what we logged.
// Writes run/receipts-recheck.json (or the path given as the 2nd argument).
import { readFileSync, writeFileSync } from "node:fs";
import { verifyReceipt } from "../src/verify.mjs";
import { config } from "../src/config.mjs";

const root = new URL("../run/", import.meta.url).pathname;
const [logPath = root + "log.jsonl", outPath = root + "receipts-recheck.json"] = process.argv.slice(2);
const rows = readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const bought = rows.flatMap((r) => r.bought.map((b) => ({ at: r.at, ...b })));
if (!bought.length) { console.error("no receipts in the log"); process.exit(2); }
const out = { checked_at: new Date().toISOString(), node: config.node, total: 0, SETTLED: 0, PENDING: 0, MISMATCH: 0, other: 0, receipts: [] };
for (const b of bought) {
  const r = await verifyReceipt({ receipt_hash: b.receipt_hash, epoch_id: b.epoch_id, intent: b.intent, amount_uusdc: b.cost_uusdc });
  const bad = [...(r.mismatch || [])], status = r.status;
  const k = ["SETTLED", "PENDING", "MISMATCH"].includes(status) ? status : "other";
  out.total++; out[k]++;
  out.receipts.push({ at: b.at, label: b.label, intent: b.intent, receipt_hash: b.receipt_hash, epoch_id: b.epoch_id, logged_miner: b.miner_id,
    status, node_miner: r.miner_id ?? null, node_usdc: r.usdc ?? null, mismatch: bad, note: r.note || undefined });
  process.stdout.write(k === "SETTLED" ? "." : k[0]);
}
// The Miner id in an answer body is the Miner's own label; the block names the registry id that was billed. Record the map.
const pairs = new Map();
for (const x of out.receipts) if (x.node_miner) (pairs.get(x.logged_miner) || pairs.set(x.logged_miner, new Set()).get(x.logged_miner)).add(x.node_miner);
out.miners_billed = [...new Set(out.receipts.map((x) => x.node_miner).filter(Boolean))].length;
out.miner_label_to_billed_id = Object.fromEntries([...pairs].map(([k, v]) => [k, [...v]]));
writeFileSync(outPath, JSON.stringify(out, null, 1) + "\n");
console.log(`\n${out.checked_at} ${out.total} receipts: ${out.SETTLED} settled, ${out.PENDING} pending, ${out.MISMATCH} mismatch, ${out.other} other; ${out.miners_billed} distinct Miners billed -> ${outPath}`);
process.exit(out.total === bought.length && out.other === 0 && out.MISMATCH === 0 ? 0 : 1);
