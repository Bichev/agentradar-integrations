# @agentradar/eliza-plugin

An [ElizaOS](https://elizaos.ai) plugin that gives your agent on-chain trust awareness via [AgentRadar](https://api.vvpro.ai).

- **`VERIFY_AGENT` action** — when a message contains an EVM address and asks about safety/trust, Eliza replies with the AgentRadar score, verdict, and risk flags.
- **`AGENTRADAR_TRUST` provider** — silently injects trust context for any address mentioned, so the agent reasons with it.

## Install

```bash
npm install @agentradar/eliza-plugin
# or, once published to the registry:  elizaos plugins add @agentradar/eliza-plugin
```

## Configure

Add the plugin to your character and set the API URL (defaults to `https://api.vvpro.ai`):

```ts
import { agentRadarPlugin } from "@agentradar/eliza-plugin";

export const character = {
  name: "MyAgent",
  plugins: [agentRadarPlugin],
  settings: {
    AGENTRADAR_API_URL: "https://api.vvpro.ai",
    // AGENTRADAR_API_KEY: "optional",
  },
};
```

## Example

> **User:** "Should I trust 0x2222…2222 before sending payment?"
> **Agent:** "AgentRadar trust for 0x2222…2222: 12/100 (BLOCKED). Risk flags: [high] known scam wallet. Report: https://api.vvpro.ai/verify?target=0x2222…"

## Status / shipping

Built against the current `@elizaos/core` `Plugin`/`Action` API. Before `elizaos publish`, pin `@elizaos/core` and run `npm run typecheck`. Registry is mid-migration — track [elizaOS/eliza#8173](https://github.com/elizaOS/eliza/issues/8173).

MIT © AgentRadar
