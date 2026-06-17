# AgentRadar Badge Embed Kit

One `<img>` tag turns any agent/wallet row in an explorer into a live trust signal. Targets: **x402scan**, **Agentscan**, **8004agents**, **trust8004**, **AWE AgentBeat** (map rows #4 / #9 / #10).

## The endpoint

```
GET https://api.vvpro.ai/badge/{address}?style={flat|pill|detailed}&label={text}
→ image/svg+xml   (cached 5 min; computes the score on first hit)
```

- `address` — EVM address (`0x…40hex`)
- `style` — `flat` (default), `pill`, or `detailed` (card with per-signal bars)
- `label` — left-side text (default `AgentRadar`)

Color encodes the verdict: TRUSTED green · VERIFIED blue · CAUTION amber · RISKY red · BLOCKED dark-red.

## Copy-paste snippets

**Markdown**
```md
[![AgentRadar trust](https://api.vvpro.ai/badge/0xADDRESS?style=pill)](https://api.vvpro.ai/verify?target=0xADDRESS)
```

**HTML (explorer table cell)**
```html
<a href="https://api.vvpro.ai/verify?target=0xADDRESS" target="_blank" rel="noopener" title="AgentRadar trust score">
  <img src="https://api.vvpro.ai/badge/0xADDRESS?style=flat" alt="AgentRadar trust score" height="20" loading="lazy" />
</a>
```

**React (explorer column)**
```tsx
export function TrustBadge({ address }: { address: string }) {
  return (
    <a href={`https://api.vvpro.ai/verify?target=${address}`} target="_blank" rel="noopener noreferrer">
      <img src={`https://api.vvpro.ai/badge/${address}?style=flat`} alt="AgentRadar trust" height={20} loading="lazy" />
    </a>
  );
}
```

**Detailed card (profile pages)**
```html
<img src="https://api.vvpro.ai/badge/0xADDRESS?style=detailed" alt="AgentRadar trust card" width="300" loading="lazy" />
```

## Why a host wants this

- Free, zero-maintenance: just an image URL on data they already display (payee wallets / agent owners).
- Adds a trust dimension their users are actively asking for (post-ClawHavoc, post-`x402-kit`).
- Click-through deep-links to the full AgentRadar report — a value-add for their users, not a leak.

See [`examples.html`](./examples.html) for a rendered preview.
