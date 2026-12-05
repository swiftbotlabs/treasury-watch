// All limits in micro-USDC (6 decimals). 10000 = $0.01. Testnet only: Telegraph devnode, Ethereum Sepolia escrow, test USDC.
export const config = {
  rail: "escrow",                                                    // prepaid escrow on the Telegraph Diamond (Ethereum Sepolia)
  node: process.env.TELEGRAPH_NODE || "https://devnode.telegraphprotocol.com",
  network: "eip155:11155111",
  maxPerCall: Number(process.env.GG_MAX_PER_CALL || 30000),          // $0.03 hard cap per request (client side)
  maxPerDay: Number(process.env.GG_MAX_PER_DAY || 1000000),          // $1.00 hard cap per UTC day (client side, from the ledger)
  timeoutMs: Number(process.env.GG_TIMEOUT_MS || 120000),
  ledgerPath: process.env.GG_LEDGER || new URL("../ledger.jsonl", import.meta.url).pathname,
};
