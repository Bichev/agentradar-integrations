/**
 * @agentradar/eliza-plugin — ElizaOS plugin for AgentRadar trust scoring.
 *
 * Exposes a VERIFY_AGENT action: when a user/agent asks to check an address,
 * Eliza calls AgentRadar and replies with the trust score, verdict, and flags.
 */
import type {
	Action,
	ActionResult,
	HandlerCallback,
	IAgentRuntime,
	Memory,
	Plugin,
	Provider,
	State,
} from "@elizaos/core";

const ADDRESS_RE = /0x[0-9a-fA-F]{40}/;

function baseUrlFrom(runtime: IAgentRuntime): string {
	const url = runtime.getSetting("AGENTRADAR_API_URL");
	const base = typeof url === "string" && url.length > 0 ? url : "https://api.vvpro.ai";
	return base.replace(/\/$/, "");
}

function headersFrom(runtime: IAgentRuntime): Record<string, string> {
	const headers: Record<string, string> = { accept: "application/json" };
	const key = runtime.getSetting("AGENTRADAR_API_KEY");
	if (typeof key === "string" && key.length > 0) headers["x-api-key"] = key;
	return headers;
}

interface VerifyResponse {
	score?: number;
	verdict?: string;
	riskFlags?: { severity: string; message: string }[];
}

async function fetchTrust(
	runtime: IAgentRuntime,
	address: string,
): Promise<VerifyResponse & { ok: boolean; status: number }> {
	const res = await fetch(`${baseUrlFrom(runtime)}/verify?target=${address.toLowerCase()}`, {
		headers: headersFrom(runtime),
	});
	if (!res.ok) return { ok: false, status: res.status };
	const d = (await res.json()) as VerifyResponse;
	return { ...d, ok: true, status: res.status };
}

export const verifyAgentAction: Action = {
	name: "VERIFY_AGENT",
	similes: ["CHECK_TRUST", "TRUST_SCORE", "VERIFY_WALLET", "CHECK_SCAM", "AGENTRADAR"],
	description:
		"Check an AI agent or wallet's AgentRadar trust score (0-100), verdict, and risk flags before interacting with or paying it. Use when the user mentions verifying, trusting, or checking an EVM address.",
	examples: [
		[
			{ name: "{{user}}", content: { text: "Is 0x036CbD53842c5426634e7929541eC2318f3dCF7e safe to pay?" } },
			{
				name: "{{agent}}",
				content: {
					text: "AgentRadar trust for that address: 82/100 (TRUSTED). No risk flags.",
					actions: ["VERIFY_AGENT"],
				},
			},
		],
	],
	validate: async (_runtime: IAgentRuntime, message: Memory): Promise<boolean> => {
		return ADDRESS_RE.test(message?.content?.text ?? "");
	},
	handler: async (
		runtime: IAgentRuntime,
		message: Memory,
		_state: State | undefined,
		_options: Record<string, unknown> | undefined,
		callback: HandlerCallback | undefined,
	): Promise<ActionResult> => {
		const match = (message?.content?.text ?? "").match(ADDRESS_RE);
		if (!match) {
			const text = "I couldn't find an EVM address (0x…) to verify.";
			await callback?.({ text });
			return { success: false, text };
		}
		const address = match[0];
		try {
			const d = await fetchTrust(runtime, address);
			if (!d.ok) {
				const text = `AgentRadar lookup failed (HTTP ${d.status}) for ${address}.`;
				await callback?.({ text });
				return { success: false, text, error: `HTTP ${d.status}` };
			}
			const flags =
				Array.isArray(d.riskFlags) && d.riskFlags.length > 0
					? d.riskFlags.map((f) => `[${f.severity}] ${f.message}`).join("; ")
					: "none";
			const text =
				`AgentRadar trust for ${address}: ${d.score ?? "?"}/100 (${d.verdict ?? "UNKNOWN"}). ` +
				`Risk flags: ${flags}. Report: ${baseUrlFrom(runtime)}/verify?target=${address}`;
			await callback?.({ text, actions: ["VERIFY_AGENT"], metadata: { score: d.score, verdict: d.verdict } });
			return { success: true, text, data: { address, score: d.score, verdict: d.verdict } };
		} catch (err) {
			const text = `AgentRadar errored: ${err instanceof Error ? err.message : String(err)}`;
			await callback?.({ text });
			return { success: false, text, error: err instanceof Error ? err : String(err) };
		}
	},
};

export const agentRadarProvider: Provider = {
	name: "AGENTRADAR_TRUST",
	description: "Provides AgentRadar trust context for any EVM address mentioned in the message.",
	dynamic: true,
	get: async (runtime: IAgentRuntime, message: Memory) => {
		const match = (message?.content?.text ?? "").match(ADDRESS_RE);
		if (!match) return { text: "", data: {} };
		try {
			const d = await fetchTrust(runtime, match[0]);
			if (!d.ok) return { text: "", data: {} };
			return {
				text: `AgentRadar: ${match[0]} → ${d.verdict} (${d.score}/100)`,
				data: { address: match[0], score: d.score, verdict: d.verdict },
			};
		} catch {
			return { text: "", data: {} };
		}
	},
};

export const agentRadarPlugin: Plugin = {
	name: "agentradar",
	description: "AgentRadar on-chain trust scoring — verify agents/wallets before interacting or paying.",
	actions: [verifyAgentAction],
	providers: [agentRadarProvider],
};

export default agentRadarPlugin;
