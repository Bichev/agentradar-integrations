/**
 * Example: gate an x402 `fetch` with AgentRadar trust scoring.
 *
 * Run against the LIVE AgentRadar API (no wallet needed for the trust check
 * itself — the payee scoring is a free GET):
 *
 *   npx tsx examples/with-x402-fetch.ts 0xSomePayeeAddress
 *
 * In production you'd compose `wrapFetchWithTrust` around a real paying fetch
 * from `@x402/fetch` (see the commented block below).
 */
import { checkTrust, decide, wrapFetchWithTrust } from "../src/index";

async function main() {
	const payee = process.argv[2] ?? "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

	// 1) Direct score
	const result = await checkTrust(payee);
	console.log(`AgentRadar: ${result.address} → ${result.verdict} (${result.score}/100)`);
	if (result.riskFlags.length) {
		console.log("  flags:", result.riskFlags.map((f) => `[${f.severity}] ${f.message}`).join("; "));
	}

	// 2) Policy decision
	const decision = decide(result, { minScore: 40 });
	console.log(`  decision: ${decision.allowed ? "ALLOW" : "BLOCK"} — ${decision.reason}`);

	// 3) In a real agent:
	//
	// import { wrapFetchWithPayment } from "@x402/fetch";
	// const payFetch = wrapFetchWithPayment(fetch, walletClient);
	// const trustedFetch = wrapFetchWithTrust(payFetch, { policy: { mode: "block", minScore: 40 } });
	// const res = await trustedFetch("https://some-x402-service.example/api");
	void wrapFetchWithTrust;
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
