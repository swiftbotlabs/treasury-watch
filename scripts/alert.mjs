#!/usr/bin/env node
// node scripts/alert.mjs <cycle.json> <notify.md>: prints the one-line summary; writes the alert file only when there are notifications.
import { readFileSync, writeFileSync } from "node:fs";
const [inp, outp] = process.argv.slice(2);
const d = JSON.parse(readFileSync(inp, "utf8"));
const n = d.notifications || [];
console.log(`${d.at} spent ${d.spent_uusdc} uUSDC, verified ${(d.verified || []).length}, rejected ${(d.rejected || []).length}, alerts ${n.length}`);
if (n.length && outp) writeFileSync(outp, `# Treasury alert ${d.at}\n\n` + n.map((x) => `- ${x}`).join("\n") + "\n");
