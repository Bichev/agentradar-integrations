/**
 * @agentradar/agentkit — Coinbase AgentKit action provider for AgentRadar.
 *
 * Adds two AI-callable actions to any AgentKit agent:
 *   - verify_agent     → trust score + verdict + risk flags for an address
 *   - get_trust_badge  → an embeddable AgentRadar badge URL
 *
 * Built with `customActionProvider` so it needs no decorator/tsconfig changes.
 */
import { z } from "zod";
import { type EvmWalletProvider, customActionProvider } from "@coinbase/agentkit";

export interface AgentRadarConfig {
	/** AgentRadar API base URL. Default `https://api.vvpro.ai`. */
	baseUrl?: string;
	/** Optional API key (sent as `x-api-key`). */
	apiKey?: string;
}

const AddressSchema = z.object({
	address: z.string().describe("The EVM address (0x…) of the agent/wallet to check"),
});

const BadgeSchema = z.object({
	address: z.string().describe("The EVM address (0x…) to render a trust badge for"),
	style: z.enum(["flat", "pill", "detailed"]).optional().describe("Badge style (default flat)"),
});

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

interface VerifyResponse {
	score?: number;
	verdict?: string;
	riskFlags?: { severity: string; message: string }[];
}

/**
 * Create the AgentRadar action provider. Register it with AgentKit:
 *
 * ```ts
 * import { AgentKit } from "@coinbase/agentkit";
 * import { agentRadarActionProvider } from "@agentradar/agentkit";
 *
 * const agentkit = await AgentKit.from({
 *   walletProvider,
 *   actionProviders: [agentRadarActionProvider()],
 * });
 * ```
 */
export function agentRadarActionProvider(config: AgentRadarConfig = {}) {
	const baseUrl = (config.baseUrl ?? "https://api.vvpro.ai").replace(/\/$/, "");
	const headers: Record<string, string> = { accept: "application/json" };
	if (config.apiKey) headers["x-api-key"] = config.apiKey;

	return customActionProvider<EvmWalletProvider>([
		{
			name: "verify_agent",
			description:
				"Check an AI agent or wallet's AgentRadar trust score BEFORE interacting with or paying it. " +
				"Returns a composite score (0-100), a verdict (TRUSTED/VERIFIED/CAUTION/RISKY/BLOCKED), and risk flags.",
			schema: AddressSchema,
			invoke: async (args: z.infer<typeof AddressSchema>) => {
				const address = args.address.toLowerCase();
				if (!ADDRESS_RE.test(address)) return `Invalid EVM address: ${args.address}`;
				try {
					const res = await fetch(`${baseUrl}/verify?target=${address}`, { headers });
					if (!res.ok) return `AgentRadar verify failed: HTTP ${res.status}`;
					const d = (await res.json()) as VerifyResponse;
					const flags =
						Array.isArray(d.riskFlags) && d.riskFlags.length > 0
							? d.riskFlags.map((f) => `[${f.severity}] ${f.message}`).join("; ")
							: "none";
					return (
						`AgentRadar trust for ${address}: ${d.score ?? "?"}/100 (${d.verdict ?? "UNKNOWN"}). ` +
						`Risk flags: ${flags}. Full report: ${baseUrl}/verify?target=${address}`
					);
				} catch (err) {
					return `AgentRadar verify errored: ${err instanceof Error ? err.message : String(err)}`;
				}
			},
		},
		{
			name: "get_trust_badge",
			description: "Get an embeddable AgentRadar trust-badge image URL (SVG) for an address.",
			schema: BadgeSchema,
			invoke: async (args: z.infer<typeof BadgeSchema>) => {
				const address = args.address.toLowerCase();
				if (!ADDRESS_RE.test(address)) return `Invalid EVM address: ${args.address}`;
				const style = args.style ?? "flat";
				return `${baseUrl}/badge/${address}?style=${style}`;
			},
		},
	]);
}

export default agentRadarActionProvider;
