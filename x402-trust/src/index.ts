/**
 * @agentradar/x402-trust
 *
 * A pre-pay trust gate for x402 agent payments. Before an agent settles an
 * HTTP 402, score the payee wallet with AgentRadar and block (or warn) when the
 * verdict is untrustworthy. Library-agnostic: it works with any x402 client by
 * wrapping the paying `fetch`, and is driven entirely by the x402 protocol's
 * 402 response schema (`accepts[].payTo`) — not by any one client's internals.
 */

export type Verdict = "TRUSTED" | "VERIFIED" | "CAUTION" | "RISKY" | "BLOCKED";

export interface RiskFlag {
	severity: string;
	message: string;
	[key: string]: unknown;
}

export interface TrustResult {
	/** Lower-cased EVM address that was scored. */
	address: string;
	/** Composite trust score 0–100. */
	score: number;
	verdict: Verdict;
	riskFlags: RiskFlag[];
	/** Raw `/verify` response for callers that want the full payload. */
	raw?: unknown;
}

export interface TrustPolicy {
	/** Verdicts that block a payment. Default: `["BLOCKED"]`. */
	blockVerdicts?: Verdict[];
	/** Block when the composite score is below this threshold (0–100). */
	minScore?: number;
	/** `"block"` (throw on a bad payee) or `"warn"` (log + continue). Default `"block"`. */
	mode?: "block" | "warn";
}

export interface TrustGateOptions {
	/** AgentRadar API base URL. Default `https://api.vvpro.ai`. */
	baseUrl?: string;
	/** Optional API key, sent as `x-api-key`. */
	apiKey?: string;
	/** Trust policy. */
	policy?: TrustPolicy;
	/** Custom fetch implementation (defaults to global `fetch`). */
	fetchImpl?: typeof fetch;
	/** In-memory cache TTL in ms for `/verify` results. Default 60_000. `0` disables. */
	cacheTtlMs?: number;
	/** Called for every payee decision (allowed or blocked) — useful for logging/telemetry. */
	onDecision?: (decision: TrustDecision) => void;
}

export interface TrustDecision {
	allowed: boolean;
	reason: string;
	result: TrustResult;
}

const DEFAULT_BASE_URL = "https://api.vvpro.ai";
const DEFAULT_CACHE_TTL_MS = 60_000;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Thrown by the gate (in `"block"` mode) when a payee fails the trust policy. */
export class TrustBlockedError extends Error {
	readonly decision: TrustDecision;
	constructor(decision: TrustDecision) {
		super(
			`x402-trust blocked payment to ${decision.result.address}: ${decision.reason} ` +
				`(score ${decision.result.score}/100, verdict ${decision.result.verdict})`,
		);
		this.name = "TrustBlockedError";
		this.decision = decision;
	}
}

interface CacheEntry {
	result: TrustResult;
	expires: number;
}
const cache = new Map<string, CacheEntry>();

/** Query AgentRadar for a single wallet's trust score. */
export async function checkTrust(address: string, opts: TrustGateOptions = {}): Promise<TrustResult> {
	const normalized = address.toLowerCase();
	const ttl = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;

	if (ttl > 0) {
		const hit = cache.get(normalized);
		if (hit && hit.expires > Date.now()) return hit.result;
	}

	const baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
	const doFetch = opts.fetchImpl ?? globalThis.fetch;
	if (!doFetch) {
		throw new Error("No fetch implementation available; pass `fetchImpl` (Node <18) ");
	}

	const headers: Record<string, string> = { accept: "application/json" };
	if (opts.apiKey) headers["x-api-key"] = opts.apiKey;

	const res = await doFetch(`${baseUrl}/verify?target=${normalized}`, { headers });
	if (!res.ok) {
		throw new Error(`AgentRadar /verify returned ${res.status} for ${normalized}`);
	}
	const body = (await res.json()) as {
		address?: string;
		score?: number;
		verdict?: Verdict;
		riskFlags?: RiskFlag[];
	};

	const result: TrustResult = {
		address: normalized,
		score: typeof body.score === "number" ? body.score : 0,
		verdict: body.verdict ?? "BLOCKED",
		riskFlags: Array.isArray(body.riskFlags) ? body.riskFlags : [],
		raw: body,
	};

	if (ttl > 0) cache.set(normalized, { result, expires: Date.now() + ttl });
	return result;
}

/** Apply a policy to a trust result. */
export function decide(result: TrustResult, policy: TrustPolicy = {}): TrustDecision {
	const blockVerdicts = policy.blockVerdicts ?? ["BLOCKED"];
	if (blockVerdicts.includes(result.verdict)) {
		return { allowed: false, reason: `verdict is ${result.verdict}`, result };
	}
	if (typeof policy.minScore === "number" && result.score < policy.minScore) {
		return { allowed: false, reason: `score ${result.score} < minScore ${policy.minScore}`, result };
	}
	return { allowed: true, reason: "passes trust policy", result };
}

/**
 * Pull payee addresses out of an x402 `402` response body. Handles the standard
 * `{ accepts: [{ payTo, ... }] }` shape plus a few defensive fallbacks.
 */
export function extractPayTo(payload: unknown): string[] {
	const out = new Set<string>();
	const add = (v: unknown) => {
		if (typeof v === "string" && ADDRESS_RE.test(v)) out.add(v.toLowerCase());
	};
	if (payload && typeof payload === "object") {
		const p = payload as Record<string, unknown>;
		const accepts = Array.isArray(p.accepts) ? p.accepts : [];
		for (const a of accepts) {
			if (a && typeof a === "object") {
				const rec = a as Record<string, unknown>;
				add(rec.payTo);
				add(rec.payToAddress);
				add(rec.recipient);
			}
		}
		// Some servers put a single requirement at the top level.
		add(p.payTo);
		add(p.recipient);
	}
	return [...out];
}

/**
 * Check every payee in a 402 payload against the policy. In `"block"` mode this
 * throws `TrustBlockedError` on the first failure; in `"warn"` mode it returns
 * all decisions without throwing.
 */
export async function assertPayeesTrusted(
	payload: unknown,
	opts: TrustGateOptions = {},
): Promise<TrustDecision[]> {
	const payees = extractPayTo(payload);
	const decisions: TrustDecision[] = [];
	const mode = opts.policy?.mode ?? "block";
	for (const payee of payees) {
		const result = await checkTrust(payee, opts);
		const decision = decide(result, opts.policy);
		decisions.push(decision);
		opts.onDecision?.(decision);
		if (!decision.allowed && mode === "block") {
			throw new TrustBlockedError(decision);
		}
	}
	return decisions;
}

/**
 * Wrap a payment-enabled `fetch` (e.g. from `wrapFetchWithPayment` in
 * `@x402/fetch`) so that AgentRadar scores the payee before any payment is made.
 *
 * Flow: probe the URL without paying → if it's a `402`, read `accepts[].payTo`,
 * score each payee, enforce the policy, then delegate to `payFetch` (which
 * performs the actual x402 settlement). Non-402 responses pass straight through.
 */
export function wrapFetchWithTrust(
	payFetch: typeof fetch,
	opts: TrustGateOptions = {},
): typeof fetch {
	const probeFetch = opts.fetchImpl ?? globalThis.fetch;
	const mode = opts.policy?.mode ?? "block";

	const trustedFetch = async (
		input: Parameters<typeof fetch>[0],
		init?: Parameters<typeof fetch>[1],
	): Promise<Response> => {
		const probe = await probeFetch(input, init);
		if (probe.status !== 402) {
			// Free resource (or a non-payment error) — nothing to gate.
			return probe;
		}

		let body: unknown;
		try {
			body = await probe.clone().json();
		} catch {
			body = undefined;
		}

		const payees = extractPayTo(body);
		for (const payee of payees) {
			const result = await checkTrust(payee, opts);
			const decision = decide(result, opts.policy);
			opts.onDecision?.(decision);
			if (!decision.allowed && mode === "block") {
				throw new TrustBlockedError(decision);
			}
		}

		// All payees cleared the policy (or warn-mode) — let the x402 client pay.
		return payFetch(input, init);
	};

	return trustedFetch as typeof fetch;
}

/**
 * Structural subset of `@x402/core`'s `PaymentCreationContext` — declared
 * locally so this package keeps zero dependencies. The real context always
 * satisfies this shape.
 */
export interface PaymentCreationContextLike {
	paymentRequired?: unknown;
	selectedRequirements?: { payTo?: unknown; [key: string]: unknown };
}

/**
 * Create a native x402 lifecycle hook for `x402Client.onBeforePaymentCreation`
 * (see https://docs.x402.org/advanced-concepts/lifecycle-hooks). The hook
 * scores the selected payee with AgentRadar right before the payment payload
 * is created and — in `"block"` mode — aborts the payment via the protocol's
 * own `{ abort: true, reason }` mechanism (no throw, no fetch wrapping).
 *
 * Works with any x402 v2 transport (HTTP, MCP) since the hook lives on the
 * transport-agnostic `x402Client`:
 *
 * ```ts
 * import { x402Client } from "@x402/core";
 * import { createTrustHook } from "@agentradar/x402-trust";
 *
 * const client = new x402Client();
 * client.onBeforePaymentCreation(createTrustHook({ policy: { minScore: 40 } }));
 * ```
 *
 * Failure semantics: if the AgentRadar API is unreachable, `"block"` mode
 * aborts (fail-closed) and `"warn"` mode proceeds (fail-open).
 */
export function createTrustHook(
	opts: TrustGateOptions = {},
): (context: PaymentCreationContextLike) => Promise<void | { abort: true; reason: string }> {
	const mode = opts.policy?.mode ?? "block";

	return async (context) => {
		const payTo = context?.selectedRequirements?.payTo;
		if (typeof payTo !== "string" || !ADDRESS_RE.test(payTo)) {
			// Nothing gateable (non-EVM scheme or malformed requirement) — stand aside.
			return;
		}

		let result: TrustResult;
		try {
			result = await checkTrust(payTo, opts);
		} catch (err) {
			if (mode === "block") {
				return {
					abort: true,
					reason: `agentradar trust check failed: ${err instanceof Error ? err.message : String(err)}`,
				};
			}
			return;
		}

		const decision = decide(result, opts.policy);
		opts.onDecision?.(decision);

		if (!decision.allowed && mode === "block") {
			return {
				abort: true,
				reason:
					`agentradar blocked payment to ${result.address}: ${decision.reason} ` +
					`(score ${result.score}/100, verdict ${result.verdict})`,
			};
		}
	};
}

/** Convenience factory binding a single set of options to all helpers. */
export function createTrustGate(opts: TrustGateOptions = {}) {
	return {
		checkTrust: (address: string) => checkTrust(address, opts),
		assertPayeesTrusted: (payload: unknown) => assertPayeesTrusted(payload, opts),
		wrapFetchWithTrust: (payFetch: typeof fetch) => wrapFetchWithTrust(payFetch, opts),
		createTrustHook: () => createTrustHook(opts),
		decide: (result: TrustResult) => decide(result, opts.policy),
	};
}

/** Clear the in-memory verify cache (useful in tests). */
export function _clearTrustCache(): void {
	cache.clear();
}
