# 0xGasless agent-sdk — AgentRadar trust check (contribution)

**Target:** [`0xgasless/agent-sdk`](https://github.com/0xgasless/agent-sdk) — already integrates ERC-8004 + x402, so a pre-payment trust check is a natural, low-friction addition.

**Proposal:** add an optional `agentRadarTrustCheck` helper the SDK (or its users) can call before settling an x402 payment / accepting a counterparty. Non-breaking, opt-in, zero new deps.

## Drop-in helper

See [`trust-check.ts`](./trust-check.ts). It's framework-agnostic (uses global `fetch`) and mirrors `@agentradar/x402-trust`'s policy model so behavior is consistent across integrations.

## Suggested integration point

In the SDK's payment path (wherever a 402 / counterparty address is resolved before funds move), gate on:

```ts
import { agentRadarTrustCheck } from "./trust-check";

const decision = await agentRadarTrustCheck(payeeAddress, { minScore: 40 });
if (!decision.allowed) {
  throw new Error(`Payment blocked by AgentRadar: ${decision.reason}`);
}
// ...proceed with the existing x402 settlement
```

## PR notes (for the maintainers)

- **Title:** `feat: optional AgentRadar trust check before x402 payments`
- **Why:** the SDK already speaks ERC-8004 + x402; "verify before you transact" closes the loop against scam payees (cf. the `x402-kit` phishing campaign, June 2026). Opt-in, defaults off, no new dependencies.
- **Surface:** one helper + an optional config flag (`trustCheck: { enabled, minScore, mode }`) on the payment call.
- **Provider:** AgentRadar `GET https://api.vvpro.ai/verify?target=<addr>` (free read; optional API key).

First step: open a GitHub issue describing the idea + link this snippet, then a small PR. A short DM to the maintainers (warm — they already speak our exact stack) accompanies it.
