# Treasury Watch

For people who run a small crypto treasury (a fund, a DAO, a company wallet) and cannot watch it all night.
An agent wakes every hour, buys price and wallet-balance intelligence from Telegraph Miners within a budget you set, and checks every paid answer against a free public source.
It alerts you only on verified moves, each with a receipt you can re-check on the Telegraph node. Testnet today (Telegraph test USDC).

Built for the Telegraph Hackathon Season II, use case #21 "Continuous Autonomous Intelligence" (agents in OpenClaw or Hermes that buy specialist intelligence within authorised budgets, verify it and notify users).

## What one cycle does

1. **Discover**: reads the node's live Intent catalogue and picks, per need, the Intent with the most Miners in the right family (`CRYPTO_PRICE`, `WALLET_BALANCE_CHECK`, `NEWS_SEARCH`) and fills its published parameters. No hard-coded Intent names.
2. **Buy within a budget**: one paid ask per asset and per wallet, $0.01 each, stopped by a per-cycle and a per-UTC-day budget (plus hard client caps). A skipped buy is logged as "authorised budget reached", never overspent.
3. **Verify**: every price is compared with Coinbase's public spot price (1.5% tolerance); every balance with the chain itself over a public RPC (`eth_getBalance` / `balanceOf`). A paid answer that disagrees is dropped and logged under `rejected`; for balances the chain value wins.
4. **Decide**: a verified price move of 1.5% or more since the last verified value (or a balance change over the wallet's threshold) is significant; for a price move it buys one news search for context.
5. **Notify**: returns plain notifications; the agent (Hermes Agent, following `agent/CRON.md`) writes one alert file per cycle that has any.

Code: `src/watch.mjs` (the cycle), `src/watch-cli.mjs` (one cycle, appends to the log), `src/telegraph.mjs` (paid ask on the escrow rail, signs only the known message), `src/chain.mjs` (free chain reads), `src/verify.mjs` (receipt check). `src/watch.mjs` and `src/watch-cli.mjs` are byte-for-byte the files that produced the run below; `src/telegraph.mjs` is trimmed to the escrow rail it used.

## The overnight run (30 Nov - 1 Dec 2026, testnet)

All files in [`run/`](run/); numbers in [`run/RESULTS.md`](run/RESULTS.md), generated from them.

- 21 cycles over 19.9 h; 17 were Hermes Agent turns (a hosted Gemini Flash-Lite model reading `agent/CRON.md` and running the CLI), the rest our plain scheduler. One 3.4 h gap (30 Nov 11:54Z to 15:20Z: the loop died and the VM rebooted). Not filled in.
- 97 paid answers, 0.97 test USDC. All 97 receipts re-checked on the Telegraph node on 5 Dec 2026 21:29 UTC: 97 settled, 0 pending, 0 mismatch; 12 distinct Miners billed.
- 95 of 95 price and balance answers checked against a free source; **15 dropped** because they disagreed (7 USDC balances answered with the ETH balance, 7 ETH balances rounded, 1 BTC price that was an ETH price).
- The day budget (0.50) **stopped 9 buys** on 30 Nov instead of overspending.
- **2 alerts** to the owner (`run/notify/`): SOL +2.74% and ETH +1.6%, both verified against the public spot price, each with its receipt.

Limits, plainly: testnet payments only; the watch-list is two public exchange wallets used as a demo, not a customer's treasury; one overnight run; no outside users yet.

## Reproduce it (no wallet, no keys, no network)

Node 20+. No `npm install` needed for these:

```
npm test                     # 10 offline tests (1 is skipped until viem is installed)
npm run score                # recompute the numbers from run/ ; add -- --write to regenerate run/RESULTS.md
npm run replay               # dry run: replays all 21 cycles through the same cycle() code with the recorded answers
node src/replay.mjs --cycle 13   # one recorded cycle (the SOL alert), printed as the CLI prints it
```

`npm run replay` rebuilds each cycle's outside inputs (catalogue, paid answers with their receipts, spot price, chain balance, clock) from its log line and checks that the code makes the same decisions it logged: what was verified, what was rejected, which buys the budget stopped, and which alerts went out. Expected last line: `REPLAY OK: 21 of 21 cycles reproduce the logged decisions (no network, no payment)`. The tests include positive controls: with a looser day budget or a 100% price tolerance the replay no longer matches.

Re-check the receipts on the node yourself (read-only, network, no key): `npm run receipts`, or one by hand:

```
curl https://devnode.telegraphprotocol.com/v1/blocks/91/deliveries/0x2806b8b4b6aecb2584fce4d2113168cf0a17736fbbdd2a5e0984ae33321673f9
```

## Run it live (testnet)

1. `npm install` (one dependency, viem, for signing) and `cp .env.example .env`; put a throwaway testnet key in `TELEGRAPH_PAYER_KEY` with Telegraph test USDC deposited in the devnode escrow (Ethereum Sepolia).
2. `mkdir -p data && cp config.example.json data/config.json` and set your assets, wallets (address, chain, token, alert threshold) and budget (`perCycleUusdc`, `perDayUusdc`, in micro-USDC).
3. One cycle: `node src/watch-cli.mjs data/config.json data/state.json data/log.jsonl` (prints the cycle as JSON, appends it to the log). Cost: $0.01 per ask, 5 to 6 asks a cycle with this config.
4. Every hour with Hermes Agent: `agent/hermes-hourly.sh` (one agent turn per hour following `agent/CRON.md`; writes `data/notify/*.md` and `data/runline.log`). Without an LLM: `agent/hourly.sh` (same cycle, deterministic alert file). OpenClaw or plain cron can call the same CLI.

The overnight run used the same CLI inside a network-fenced sandbox; `run/CRON.as-run.md` is the exact prompt it was given.

## Shared parts

The Telegraph client, receipt check and chain reads come from our Gig Guard project, and the run was first reported inside the Gig Guard entry. This repository is the watch on its own, with its own run, results and tests.

Maintained by Swift Bot Labs (github.com/swiftbotlabs). MIT licence.
