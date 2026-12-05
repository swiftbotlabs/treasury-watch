#!/usr/bin/env node
// Dry run with recorded answers: replays the overnight run's cycles through the SAME cycle() code (src/watch.mjs) with no
// network, no wallet and no payment. Every outside input of a cycle (the Intent catalogue, each Miner's paid answer with its
// receipt, the public spot price, the chain balance, the clock) is rebuilt from that cycle's line in run/log.jsonl, and the
// decisions the code makes now (verify, reject, budget skips, alerts) are compared with the decisions it logged then.
//
//   node src/replay.mjs                       replay all cycles of run/log.jsonl, print one line each, exit 1 on any difference
//   node src/replay.mjs --cycle 13            print cycle 13 (1-based) as the CLI would print it, from recorded answers
//   node src/replay.mjs <log.jsonl> <config.json>
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { cycle, NEEDS } from "./watch.mjs";

const num = (s) => (s == null ? null : Number(s));

/** Rebuild the outside world one logged cycle saw. Returns the injections cycle() accepts. */
export function recordedWorld(row, cfg) {
  const fam = Object.fromEntries(Object.entries(NEEDS));
  const catalogue = Object.entries(row.discovered || {}).map(([need, d]) => ({ intent_name: d.intent, family: fam[need], miner_count: d.miners, lifecycle_state: "active", canonical: true }));
  const params = Object.fromEntries(Object.values(row.discovered || {}).map((d) => [d.intent, d.params]));
  const fetchImpl = async (url) => {
    const u = String(url);
    const body = /\/engine\/v1\/intents$/.test(u) ? catalogue
      : /\/engine\/v1\/intents\//.test(u) ? { request: { params: params[decodeURIComponent(u.split("/").pop())] || [] } }
      : null;
    if (!body) throw new Error(`replay: no recorded answer for ${u}`);
    return { ok: true, status: 200, json: async () => body };
  };
  const ver = Object.fromEntries((row.verified || []).map((v) => [v.label, v]));
  const rej = Object.fromEntries((row.rejected || []).map((v) => [v.label, v]));
  const bought = Object.fromEntries((row.bought || []).map((b) => [b.label, b]));
  const failed = Object.fromEntries((row.skipped || []).filter((s) => s.reason.startsWith("no answer: ")).map((s) => [s.label, s.reason.slice(11)]));
  const walletByKey = Object.fromEntries((cfg.wallets || []).map((w) => [`${w.address}|${w.token || ""}`, w.label]));
  const labelOf = (intent, p) => p.symbol ? `price:${p.symbol}` : p.address ? `balance:${walletByKey[`${p.address}|${p.token || ""}`]}` : p.query ? `news:${p.query.split(" ")[0]}` : intent;
  const paidValue = (label) => {
    const r = rej[label]?.why?.match(/^paid (\S+) vs/);
    if (r) return num(r[1]);
    return ver[label]?.value ?? null;
  };
  const askImpl = async (intent, p) => {
    const label = labelOf(intent, p);
    if (failed[label]) throw new Error(failed[label]);
    const b = bought[label];
    if (!b) throw new Error(`replay: ${label} was not bought in the recorded cycle`);
    const v = paidValue(label);
    const result = label.startsWith("price:") ? { price_usd: v } : label.startsWith("balance:") ? { balance: v } : { articles: [] };
    return { result, receipt: { receipt_hash: b.receipt_hash, epoch_id: b.epoch_id }, cost_usd: b.cost_uusdc / 1e6, miner_id: b.miner_id };
  };
  const spot = async (sym) => {
    const s = (ver[`price:${sym}`]?.check || rej[`price:${sym}`]?.why || "").match(/public spot (\S+)/);
    return s ? num(s[1]) : null;
  };
  const chainRead = async (address, chain, token) => {
    const label = `balance:${walletByKey[`${address}|${token || ""}`]}`;
    const v = ver[label];
    if (!v || v.check.startsWith("unverified")) return null;
    return { balance: v.value, source: v.check };
  };
  return { fetchImpl, askImpl, spot, chainRead, now: () => new Date(row.at) };
}

/** Replay rows in order, carrying state. Returns [{ at, same, diff, out }]. */
export async function replayLog(rows, cfg) {
  let state = {};
  const res = [];
  for (const row of rows) {
    const r = await cycle(cfg, state, recordedWorld(row, cfg));
    state = r.state;
    const { state: _s, ...out } = r;
    out.bought = out.bought.map(({ result, ...b }) => b);
    const diff = Object.keys(row).filter((k) => !isDeepStrictEqual(row[k], out[k]));
    res.push({ at: row.at, same: diff.length === 0, diff, out });
  }
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const ci = args.indexOf("--cycle");
  const one = ci >= 0 ? Number(args.splice(ci, 2)[1]) : null;
  const root = new URL("../run/", import.meta.url).pathname;
  const [logPath = root + "log.jsonl", cfgPath = root + "config.json"] = args;
  const rows = readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  if (!rows.length) { console.error("replay: empty log"); process.exit(2); }
  const res = await replayLog(rows, cfg);
  if (one != null) {
    if (!(one >= 1 && one <= res.length)) { console.error(`--cycle must be 1..${res.length}`); process.exit(2); }
    console.log(JSON.stringify(res[one - 1].out, null, 1));
    process.exit(res[one - 1].same ? 0 : 1);
  }
  for (const [i, r] of res.entries()) {
    const o = r.out;
    console.log(`${String(i + 1).padStart(2)} ${r.at}  bought ${o.bought.length}  verified ${o.verified.length}  rejected ${o.rejected.length}  skipped ${o.skipped.length}  alerts ${o.notifications.length}  ${r.same ? "same as logged" : "DIFFERS: " + r.diff.join(",")}`);
  }
  const bad = res.filter((r) => !r.same).length;
  console.log(bad ? `REPLAY FAIL: ${bad} of ${res.length} cycles differ from the log` : `REPLAY OK: ${res.length} of ${res.length} cycles reproduce the logged decisions (no network, no payment)`);
  process.exit(bad ? 1 : 0);
}
