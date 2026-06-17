/**
 * AgentRadar trust check — drop-in helper for 0xgasless/agent-sdk.
 *
 * Framework-agnostic, no dependencies (global fetch, Node 20+). Call before
 * settling an x402 payment or accepting a counterparty.
 */
export type Verdict = "TRUSTED" | "VERIFIED" | "CAUTION" | "RISKY" | "BLOCKED";

export interface TrustCheckOptions {
	baseUrl?: string;
	apiKey?: string;
	/** Verdicts that block. Default `["BLOCKED"]`. */
	blockVerdicts?: Verdict[];
	/** Block below this composite score (0-100). */
	minScore?: number;
}

export interface TrustDecision {
	allowed: boolean;
	reason: string;
	address: string;
	score: number;
	verdict: Verdict;
	riskFlags: { severity: string; message: string }[];
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export async function agentRadarTrustCheck(
	address: string,
	opts: TrustCheckOptions = {},
): Promise<TrustDecision> {
	const normalized = address.toLowerCase();
	if (!ADDRESS_RE.test(normalized)) {
		return { allowed: false, reason: "invalid address", address: normalized, score: 0, verdict: "BLOCKED", riskFlags: [] };
	}
	const baseUrl = (opts.baseUrl ?? "https://api.vvpro.ai").replace(/\/$/, "");
	const headers: Record<string, string> = { accept: "application/json" };
	if (opts.apiKey) headers["x-api-key"] = opts.apiKey;

	const res = await fetch(`${baseUrl}/verify?target=${normalized}`, { headers });
	if (!res.ok) {
		return { allowed: false, reason: `verify HTTP ${res.status}`, address: normalized, score: 0, verdict: "BLOCKED", riskFlags: [] };
	}
	const d = (await res.json()) as { score?: number; verdict?: Verdict; riskFlags?: { severity: string; message: string }[] };
	const score = typeof d.score === "number" ? d.score : 0;
	const verdict = d.verdict ?? "BLOCKED";
	const riskFlags = Array.isArray(d.riskFlags) ? d.riskFlags : [];

	const blockVerdicts = opts.blockVerdicts ?? ["BLOCKED"];
	if (blockVerdicts.includes(verdict)) {
		return { allowed: false, reason: `verdict ${verdict}`, address: normalized, score, verdict, riskFlags };
	}
	if (typeof opts.minScore === "number" && score < opts.minScore) {
		return { allowed: false, reason: `score ${score} < ${opts.minScore}`, address: normalized, score, verdict, riskFlags };
	}
	return { allowed: true, reason: "passes policy", address: normalized, score, verdict, riskFlags };
}
