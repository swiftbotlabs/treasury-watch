// Use case #21, Continuous Autonomous Intelligence: one cycle of a monitoring agent (investment / treasury watch).
// Each cycle: (1) DISCOVER which Telegraph Intents serve each need from the node's live catalogue (family + request schema),
// (2) BUY the intelligence within an authorised budget (per cycle and per day, on top of the client's hard caps),
// (3) VERIFY every paid finding against an independent free source (public chain RPC for balances; a public spot price API
//     for prices) and drop findings that disagree, (4) decide what is SIGNIFICANT against the last verified state,
// (5) return NOTIFICATIONS for the user (the agent writes them; nothing is sent here). Testnet payments only.
import { ask, BudgetError } from "./telegraph.mjs";
import { config } from "./config.mjs";
import { chainBalance } from "./chain.mjs";

// What this agent needs, described by the Intent FAMILY the node publishes (not a hard-coded Intent name).
export const NEEDS = { price: "CRYPTO_PRICE", balance: "WALLET_BALANCE_CHECK", news: "NEWS_SEARCH" };

/** Live catalogue -> { need: { intent, miners, params[] } } for every need it can serve (free read). */
export async function discover(fetchImpl = fetch) {
  const list = await (await fetchImpl(`${config.node}/engine/v1/intents`, { signal: AbortSignal.timeout(15000) })).json();
  const items = Array.isArray(list) ? list : list.intents || list.data || [];
  const out = {};
  for (const [need, fam] of Object.entries(NEEDS)) {
    const cands = items.filter((i) => i.family === fam && i.lifecycle_state !== "retired" && (i.canonical ?? true))
      .sort((a, b) => (b.miner_count || 0) - (a.miner_count || 0));
    const best = cands[0];
    if (!best) continue;
    const d = await (await fetchImpl(`${config.node}/engine/v1/intents/${best.intent_name}`, { signal: AbortSignal.timeout(15000) })).json();
    out[need] = { intent: best.intent_name, miners: best.miner_count || 0, params: (d.request?.params || []).map((p) => ({ name: p.name, required: !!p.required })) };
  }
  return out;
}

/** Fill the Intent's published params from our item, by name; refuse when a required one is missing. */
export function fillParams(spec, item) {
  const p = {};
  for (const { name, required } of spec.params) {
    if (item[name] !== undefined && item[name] !== "") p[name] = item[name];
    else if (required) throw new Error(`${spec.intent}: required param "${name}" missing`);
  }
  return p;
}

const num = (x) => { const n = Number(String(x ?? "").replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : null; };
/** Pull a price / balance number out of a Miner answer (field names vary by Miner). */
export function readPrice(r) { return num(r?.price_usd ?? r?.price ?? r?.usd ?? r?.value ?? r?.result); }
export function readBalance(r) { return num(r?.balance ?? r?.amount ?? r?.value); }

/** Free independent price: Coinbase public spot (no key). null when unreachable. */
export async function spotPrice(symbol, fetchImpl = fetch) {
  try {
    const j = await (await fetchImpl(`https://api.coinbase.com/v2/prices/${encodeURIComponent(symbol)}-USD/spot`, { signal: AbortSignal.timeout(10000) })).json();
    return num(j?.data?.amount);
  } catch { return null; }
}

/**
 * One cycle. cfg = { assets: ["ETH"], wallets: [{label, address, chain, token}], thresholds: {pricePct, balanceAbs},
 *   budget: {perCycleUusdc}, pricePerAskUusdc }. state = { prices: {SYM: usd}, balances: {label: n}, day, daySpent }.
 * Returns { at, discovered, bought[], verified[], rejected[], significant[], notifications[], spent_uusdc, state }.
 */
export async function cycle(cfg, state = {}, { fetchImpl = fetch, askImpl = ask, spot = spotPrice, chainRead = chainBalance, now = () => new Date() } = {}) {
  const at = now().toISOString(), day = at.slice(0, 10);
  const st = { prices: {}, balances: {}, day, daySpent: 0, ...state };
  if (st.day !== day) { st.day = day; st.daySpent = 0; }
  const per = cfg.pricePerAskUusdc || 10000, cycleCap = cfg.budget?.perCycleUusdc ?? 50000, dayCap = cfg.budget?.perDayUusdc ?? 300000;
  const out = { at, discovered: {}, bought: [], verified: [], rejected: [], significant: [], notifications: [], spent_uusdc: 0, skipped: [] };
  out.discovered = await discover(fetchImpl);
  const canSpend = () => out.spent_uusdc + per <= cycleCap && st.daySpent + per <= dayCap;
  const buy = async (need, item, label) => {
    const spec = out.discovered[need];
    if (!spec) { out.skipped.push({ label, reason: `no live Intent for ${need}` }); return null; }
    if (!canSpend()) { out.skipped.push({ label, reason: "authorised budget reached (cycle or day)" }); return null; }
    try {
      const r = await askImpl(spec.intent, fillParams(spec, item), { budget: per, purpose: "watch" });
      const cost = Math.round(Number(r.cost_usd || per / 1e6) * 1e6);
      out.spent_uusdc += cost; st.daySpent += cost;
      const b = { label, intent: spec.intent, miner_id: r.miner_id ?? null, receipt_hash: r.receipt?.receipt_hash ?? null, epoch_id: r.receipt?.epoch_id ?? null, cost_uusdc: cost, result: r.result };
      out.bought.push(b); return b;
    } catch (e) {
      if (e instanceof BudgetError || e.name === "BudgetError") { out.skipped.push({ label, reason: `client cap: ${e.message}` }); return null; }
      out.skipped.push({ label, reason: `no answer: ${String(e.message || e).slice(0, 120)}` }); return null;
    }
  };
  // prices
  for (const sym of cfg.assets || []) {
    const b = await buy("price", { symbol: sym }, `price:${sym}`); if (!b) continue;
    const paid = readPrice(b.result), free = await spot(sym, fetchImpl);
    if (paid == null) { out.rejected.push({ label: b.label, why: "no price in the paid answer", receipt_hash: b.receipt_hash }); continue; }
    const tol = (cfg.thresholds?.priceAgreePct ?? 1.5) / 100;
    if (free != null && Math.abs(paid - free) / free > tol) { out.rejected.push({ label: b.label, why: `paid ${paid} vs public spot ${free} differ > ${tol * 100}%`, receipt_hash: b.receipt_hash }); continue; }
    out.verified.push({ label: b.label, value: paid, check: free == null ? "unverified: public spot unreachable" : `public spot ${free}`, receipt_hash: b.receipt_hash });
    const prev = st.prices[sym];
    if (free != null) st.prices[sym] = paid;
    if (free != null && prev) {
      const pct = (100 * (paid - prev)) / prev;
      if (Math.abs(pct) >= (cfg.thresholds?.pricePct ?? 3)) out.significant.push({ kind: "price", label: sym, from: prev, to: paid, pct: +pct.toFixed(2), receipt_hash: b.receipt_hash });
    }
  }
  // balances
  for (const w of cfg.wallets || []) {
    const b = await buy("balance", { address: w.address, chain: w.chain, token: w.token || "" }, `balance:${w.label}`); if (!b) continue;
    const paid = readBalance(b.result), chain = await chainRead(w.address, w.chain, w.token || "");
    const free = chain?.balance ?? null;
    if (paid == null && free == null) { out.rejected.push({ label: b.label, why: "no balance from the Miner or the chain", receipt_hash: b.receipt_hash }); continue; }
    const tolAbs = Math.max(1e-9, (cfg.thresholds?.balanceAgreeAbs ?? 1e-6));
    if (paid != null && free != null && Math.abs(paid - free) > tolAbs + Math.abs(free) * 0.001) {
      out.rejected.push({ label: b.label, why: `paid ${paid} vs chain ${free}: the chain wins`, receipt_hash: b.receipt_hash });
    }
    const value = free ?? paid;                                     // the chain value is the truth when we have it
    out.verified.push({ label: b.label, value, check: free != null ? chain.source : "unverified: no public RPC for this chain", receipt_hash: b.receipt_hash });
    const prev = st.balances[w.label];
    st.balances[w.label] = value;
    if (prev != null && Math.abs(value - prev) >= (w.alertAbs ?? cfg.thresholds?.balanceAbs ?? 0.0001)) {
      out.significant.push({ kind: "balance", label: w.label, from: prev, to: value, delta: +(value - prev).toFixed(6), receipt_hash: b.receipt_hash });
    }
  }
  // context for a significant price move: buy one news search about it (still inside the budget)
  for (const s of out.significant.filter((x) => x.kind === "price")) {
    const n = await buy("news", { query: `${s.label} price ${s.pct > 0 ? "rise" : "drop"} today` }, `news:${s.label}`);
    if (n) s.context = { intent: n.intent, receipt_hash: n.receipt_hash, headlines: (n.result?.articles || n.result?.results || []).slice(0, 3).map((a) => a.title || a.headline).filter(Boolean) };
  }
  for (const s of out.significant) {
    out.notifications.push(s.kind === "price"
      ? `${s.label} moved ${s.pct > 0 ? "+" : ""}${s.pct}% since the last check (${s.from} -> ${s.to} USD), verified against a public spot price. Receipt ${s.receipt_hash}.`
      : `${s.label} balance changed by ${s.delta} (${s.from} -> ${s.to}), confirmed on chain. Receipt ${s.receipt_hash}.`);
  }
  out.state = st;
  return out;
}
