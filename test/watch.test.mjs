// Offline unit tests of one cycle with a fake world: a lying Miner is dropped, the chain wins, the budget stops buys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cycle, fillParams } from "../src/watch.mjs";

const catalogue = [
  { intent_name: "CRYPTO_PRICE_USD", family: "CRYPTO_PRICE", miner_count: 5 },
  { intent_name: "WALLET_BALANCE_CHECK_GENERAL", family: "WALLET_BALANCE_CHECK", miner_count: 3 },
  { intent_name: "NEWS_SEARCH_GENERAL", family: "NEWS_SEARCH", miner_count: 2 },
];
const params = { CRYPTO_PRICE_USD: [{ name: "symbol", required: true }], WALLET_BALANCE_CHECK_GENERAL: [{ name: "address", required: true }, { name: "chain", required: true }, { name: "token" }], NEWS_SEARCH_GENERAL: [{ name: "query", required: true }] };
const fetchImpl = async (u) => ({ json: async () => (String(u).endsWith("/intents") ? catalogue : { request: { params: params[String(u).split("/").pop()] } }) });
let n = 0;
const world = (answers, spotPrices, chain) => ({
  fetchImpl, now: () => new Date("2026-12-01T00:00:00Z"),
  askImpl: async (intent, p) => ({ result: answers(intent, p), receipt: { receipt_hash: `0x${(++n).toString(16).padStart(64, "0")}`, epoch_id: 1 }, cost_usd: 0.01, miner_id: "1" }),
  spot: async (s) => spotPrices[s] ?? null, chainRead: async () => (chain == null ? null : { balance: chain, source: "test chain" }),
});
const cfg = { assets: ["ETH", "BTC"], wallets: [{ label: "w", address: "0x" + "1".repeat(40), chain: "ethereum", token: "" }], thresholds: { pricePct: 1.5, priceAgreePct: 1.5 }, budget: { perCycleUusdc: 60000, perDayUusdc: 500000 }, pricePerAskUusdc: 10000 };

test("a paid answer that disagrees with the free source is rejected; the chain value wins", async () => {
  const r = await cycle(cfg, {}, world((i, p) => (p.symbol === "BTC" ? { price_usd: 1622 } : p.symbol ? { price_usd: 1660 } : { balance: 0.81 }), { ETH: 1661, BTC: 58000 }, 0.8083));
  assert.deepEqual(r.rejected.map((x) => x.label), ["price:BTC", "balance:w"]);
  assert.equal(r.verified.find((v) => v.label === "balance:w").value, 0.8083);
  assert.equal(r.spent_uusdc, 30000);
});

test("a verified move over the threshold alerts, with a news buy for context", async () => {
  const r = await cycle(cfg, { prices: { ETH: 1600 }, day: "2026-12-01", daySpent: 0 }, world((i, p) => (p.query ? { articles: [{ title: "h" }] } : p.symbol ? { price_usd: p.symbol === "ETH" ? 1650 : 58000 } : { balance: 1 }), { ETH: 1651, BTC: 58010 }, 1));
  assert.equal(r.notifications.length, 1);
  assert.match(r.notifications[0], /^ETH moved \+3\.13%/);
  assert.equal(r.bought.at(-1).intent, "NEWS_SEARCH_GENERAL");
});

test("the day budget stops buys instead of overspending", async () => {
  const r = await cycle(cfg, { day: "2026-12-01", daySpent: 490000 }, world(() => ({ price_usd: 1 }), {}, null));
  assert.equal(r.bought.length, 1);
  assert.equal(r.skipped.filter((s) => /budget/.test(s.reason)).length, 2);
  assert.ok(r.state.daySpent <= 500000);
});

test("a required Intent param that is missing is refused, not guessed", () => {
  assert.throws(() => fillParams({ intent: "X", params: [{ name: "address", required: true }] }, {}), /required param "address" missing/);
});
