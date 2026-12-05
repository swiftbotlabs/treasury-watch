// Minimal Telegraph client: one paid ask on the escrow rail (Ethereum Sepolia, test USDC) with hard spending limits.
// Trimmed copy of the client in our Gig Guard repository (escrow rail only). viem is loaded only when a paid ask is made,
// so the replay, the scorer and the tests run with no dependencies installed.
import { config } from "./config.mjs";
import { append, spentToday } from "./ledger.mjs";
import { parseEscrowOption, escrowMessage, ESCROW_NETWORK } from "./escrowmsg.mjs";

export class BudgetError extends Error { name = "BudgetError"; }
export class EscrowFundsError extends Error {
  name = "EscrowFundsError";
  constructor(message, info) { super(message); this.info = info; }
}
/** Parses the node's insufficient-escrow reason. Returns { unbilled, price, balance, shortfall } in uUSDC, or null. */
export function parseEscrowShortfall(reason) {
  const m = String(reason || "").match(/unbilled=(\d+)\D+?price=(\d+)\D+?balance=(\d+)/);
  if (!m) return null;
  const [unbilled, price, balance] = m.slice(1).map(Number);
  return { unbilled, price, balance, shortfall: Math.max(0, unbilled + price - balance) };
}

/** The unsigned first leg (gets the 402 challenge). A connection failure is retried once; the signed leg never is. */
export async function unsignedLeg(url, init, { fetchImpl = fetch, pauseMs = 1500 } = {}) {
  try { return await fetchImpl(url, init); }
  catch (e) {
    if (init?.signal?.aborted || !(e instanceof TypeError)) throw e;
    await new Promise((r) => setTimeout(r, pauseMs));
    return fetchImpl(url, init);
  }
}
export const errText = (e) => { const c = e?.cause; const code = c?.code || c?.name; return String(e?.message || e) + (code ? ` (${code})` : ""); };

let account, payer;
async function signer() {
  if (account) return account;
  const key = process.env.TELEGRAPH_PAYER_KEY;
  if (!key) throw new Error("TELEGRAPH_PAYER_KEY is not set (use a testnet-only key)");
  const { privateKeyToAccount } = await import("viem/accounts");   // npm install (viem) is needed for paid asks only
  account = privateKeyToAccount(key);
  payer = account.address;
  return account;
}

function escrowFetch(maxPerCall, ctx = {}) {
  return async (url, init) => {
    const acct = await signer();
    const first = await unsignedLeg(url, init);
    if (first.status !== 402) return first;
    const h = first.headers.get("payment-required");
    const ch = h ? JSON.parse(Buffer.from(h, "base64").toString("utf8")) : await first.json();
    const opt = (ch.accepts || []).find((a) => a.scheme === "escrow" && a.network === ESCROW_NETWORK);
    if (!opt) throw new Error("node offered no escrow option");
    let amount;
    try { ({ amount } = parseEscrowOption(opt, maxPerCall, ctx.minerId)); } catch (e) { throw new BudgetError(e.message); }   // never sign an unknown text
    const now = Math.floor(Date.now() / 1000);
    const authorization = { from: acct.address.toLowerCase(), to: opt.payTo.toLowerCase(), value: String(amount),
      validAfter: String(now - 5), validBefore: String(now + 90), nonce: `tw-${now}-${Math.random().toString(36).slice(2, 10)}` };
    const message = escrowMessage({ from: authorization.from, amount, nonce: authorization.nonce, validAfter: authorization.validAfter, validBefore: authorization.validBefore, minerId: ctx.minerId });
    const signature = await acct.signMessage({ message });
    const xp = Buffer.from(JSON.stringify({ x402Version: 2, scheme: "escrow", network: opt.network, payload: { signature, authorization } })).toString("base64");
    ctx.signedUusdc = Number(amount);   // from here on the node may bill this request, whatever it answers
    return fetch(url, { ...init, headers: { ...init.headers, "X-PAYMENT": xp } });
  };
}

/** Buy one answer for `intent`. Returns { result, receipt, cost_usd, miner_id, ms }. Throws on failure. */
export async function ask(intent, params, { budget = config.maxPerCall, purpose = "", minerId } = {}) {
  if (minerId !== undefined && !/^\d{1,12}$/.test(String(minerId))) throw new Error("minerId must be a numeric Miner id");
  if (budget > config.maxPerCall) throw new BudgetError(`budget ${budget} exceeds per-call cap ${config.maxPerCall}`);
  if (spentToday() + budget > config.maxPerDay) throw new BudgetError(`daily cap ${config.maxPerDay} uUSDC reached`);
  const ctx = { signedUusdc: 0, minerId: minerId === undefined ? undefined : String(minerId) };
  const f = escrowFetch(budget, ctx);
  const charged = () => (ctx.signedUusdc ? { signed: true, charged_uusdc: ctx.signedUusdc } : {});
  const t0 = Date.now();
  let res;
  try {
    res = await f(`${config.node}/engine/v1/ask${minerId !== undefined ? `/${minerId}` : ""}`, {
      method: "POST", signal: AbortSignal.timeout(config.timeoutMs),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent, params, max_budget_usdc: budget }),
    });
  } catch (e) {
    append({ kind: "error", intent, params, purpose, error: errText(e), ...charged() });
    throw e;
  }
  const ms = Date.now() - t0;
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 500) }; }
  const rh = res.headers.get("x-telegraph-receipt") || res.headers.get("x-payment-response");
  const receipt = rh ? JSON.parse(Buffer.from(rh, "base64").toString("utf8")) : null;
  if (res.status === 402 && /insufficient escrow/i.test(`${body.reason || ""} ${body.error || ""}`)) {
    const info = parseEscrowShortfall(body.reason);
    append({ kind: "error", intent, params, purpose, status: 402, escrow: info, ms });
    throw new EscrowFundsError(`escrow balance exhausted: ${body.reason || body.error}`, info);
  }
  if (res.status !== 200 || !receipt) {
    append({ kind: "error", intent, params, purpose, status: res.status, body, ms, ...charged() });
    throw new Error(`Telegraph ${intent} failed: HTTP ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  }
  append({ kind: "purchase", intent, params, purpose, payer, network: ESCROW_NETWORK, rail: "escrow", miner_id: body.miner_id,
    cost_usd: body.cost_usd, amount_uusdc: Number(receipt.amount_uusdc || 0), receipt, result: body.result, ms });
  return { result: body.result || {}, receipt, cost_usd: body.cost_usd, miner_id: body.miner_id, ms };
}
