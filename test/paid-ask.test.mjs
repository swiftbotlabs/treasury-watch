// The paid path against a FAKE node on localhost (no network, no funds): 402 challenge -> one signed escrow payment of the
// quoted amount -> answer + receipt. Needs viem (npm install); skipped without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { challengeMessage, escrowMessage } from "../src/escrowmsg.mjs";

let viem = null;
try { viem = await import("viem"); } catch {}
const seen = [];
const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    const { intent, max_budget_usdc } = JSON.parse(b);
    const price = Math.min(10000, Number(max_budget_usdc));
    res.setHeader("content-type", "application/json");
    if (!req.headers["x-payment"]) {
      res.writeHead(402);
      return res.end(JSON.stringify({ accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: "0x72a70e949362670bf8bcead24efc5b8f950aa08b", amount: String(price), extra: { message: challengeMessage(price) } }] }));
    }
    seen.push(JSON.parse(Buffer.from(req.headers["x-payment"], "base64").toString("utf8")));
    const rc = { receipt_hash: "0x" + "cd".repeat(32), amount_uusdc: price, intent, epoch_id: 9 };
    res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify(rc)).toString("base64") });
    res.end(JSON.stringify({ miner_id: "7", cost_usd: price / 1e6, result: { price_usd: 1660.45 } }));
  });
});

test("one paid ask signs exactly the known escrow message for the quoted amount", { skip: !viem && "viem not installed (npm install)" }, async () => {
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    process.env.TELEGRAPH_NODE = `http://127.0.0.1:${srv.address().port}`;
    process.env.TELEGRAPH_PAYER_KEY = "0x" + "11".repeat(32);           // a dummy key, never funded
    process.env.GG_LEDGER = path.join(os.tmpdir(), `tw-paid-${process.pid}.jsonl`);
    const { ask } = await import("../src/telegraph.mjs");
    const r = await ask("CRYPTO_PRICE_USD", { symbol: "ETH" }, { budget: 10000 });
    assert.equal(r.result.price_usd, 1660.45);
    assert.equal(r.receipt.epoch_id, 9);
    assert.equal(seen.length, 1);
    const { signature, authorization: a } = seen[0].payload;
    assert.equal(a.value, "10000");
    const message = escrowMessage({ from: a.from, amount: 10000, nonce: a.nonce, validAfter: a.validAfter, validBefore: a.validBefore });
    assert.ok(await viem.verifyMessage({ address: a.from, message, signature }));
  } finally { srv.close(); }
});
