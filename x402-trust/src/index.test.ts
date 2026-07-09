import { afterEach, describe, expect, it, vi } from "vitest";
import {
	_clearTrustCache,
	assertPayeesTrusted,
	checkTrust,
	createTrustHook,
	decide,
	extractPayTo,
	TrustBlockedError,
	wrapFetchWithTrust,
	type TrustResult,
} from "./index";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const TRUSTED = "0x1111111111111111111111111111111111111111";
const SCAM = "0x2222222222222222222222222222222222222222";

afterEach(() => {
	_clearTrustCache();
	vi.restoreAllMocks();
});

describe("decide", () => {
	const base: TrustResult = { address: TRUSTED, score: 80, verdict: "TRUSTED", riskFlags: [] };

	it("allows a trusted result by default", () => {
		expect(decide(base).allowed).toBe(true);
	});

	it("blocks a BLOCKED verdict by default", () => {
		expect(decide({ ...base, verdict: "BLOCKED" }).allowed).toBe(false);
	});

	it("blocks below minScore", () => {
		const d = decide({ ...base, score: 30 }, { minScore: 50 });
		expect(d.allowed).toBe(false);
		expect(d.reason).toContain("minScore");
	});

	it("honors custom blockVerdicts", () => {
		expect(decide({ ...base, verdict: "RISKY" }, { blockVerdicts: ["RISKY", "BLOCKED"] }).allowed).toBe(false);
	});
});

describe("extractPayTo", () => {
	it("pulls payTo from accepts[]", () => {
		const payees = extractPayTo({
			accepts: [
				{ scheme: "exact", network: "base", payTo: TRUSTED },
				{ scheme: "exact", network: "base", payTo: SCAM },
			],
		});
		expect(payees).toEqual([TRUSTED, SCAM]);
	});

	it("dedupes and lowercases", () => {
		expect(extractPayTo({ accepts: [{ payTo: TRUSTED.toUpperCase() }, { payTo: TRUSTED }] })).toEqual([
			TRUSTED,
		]);
	});

	it("returns [] for junk", () => {
		expect(extractPayTo({ accepts: [{ payTo: "not-an-address" }] })).toEqual([]);
		expect(extractPayTo(undefined)).toEqual([]);
	});
});

describe("checkTrust", () => {
	it("calls /verify and maps the response", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ address: TRUSTED, score: 88, verdict: "TRUSTED", riskFlags: [] }),
		) as unknown as typeof fetch;

		const result = await checkTrust(TRUSTED, { fetchImpl, cacheTtlMs: 0 });
		expect(result.score).toBe(88);
		expect(result.verdict).toBe("TRUSTED");
		expect(fetchImpl).toHaveBeenCalledOnce();
		const url = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
		expect(String(url)).toContain(`/verify?target=${TRUSTED}`);
	});

	it("caches within the TTL", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 70, verdict: "VERIFIED", riskFlags: [] }),
		) as unknown as typeof fetch;
		await checkTrust(TRUSTED, { fetchImpl, cacheTtlMs: 10_000 });
		await checkTrust(TRUSTED, { fetchImpl, cacheTtlMs: 10_000 });
		expect(fetchImpl).toHaveBeenCalledOnce();
	});
});

describe("wrapFetchWithTrust", () => {
	const accepts402 = jsonResponse({ accepts: [{ payTo: SCAM }] }, 402);

	function gateFetch(verdict: string, payStatus = 200) {
		const probeFetch = vi.fn(async () => accepts402.clone()) as unknown as typeof fetch;
		const payFetch = vi.fn(async () => jsonResponse({ ok: true }, payStatus)) as unknown as typeof fetch;
		const verifyFetch = vi.fn(async () =>
			jsonResponse({ score: verdict === "BLOCKED" ? 12 : 90, verdict, riskFlags: [] }),
		) as unknown as typeof fetch;
		const wrapped = wrapFetchWithTrust(payFetch, { fetchImpl: probeFetch, cacheTtlMs: 0 });
		// checkTrust uses opts.fetchImpl (probeFetch) too; override per-call via a combined impl:
		return { wrapped, payFetch, probeFetch, verifyFetch };
	}

	it("delegates to payFetch when the payee is trusted", async () => {
		const probeFetch = vi.fn(async (url: unknown) => {
			if (String(url).includes("/verify")) {
				return jsonResponse({ score: 90, verdict: "TRUSTED", riskFlags: [] });
			}
			return jsonResponse({ accepts: [{ payTo: TRUSTED }] }, 402);
		}) as unknown as typeof fetch;
		const payFetch = vi.fn(async () => jsonResponse({ ok: true })) as unknown as typeof fetch;

		const wrapped = wrapFetchWithTrust(payFetch, { fetchImpl: probeFetch, cacheTtlMs: 0 });
		const res = await wrapped("https://api.example.com/paid");
		expect(res.status).toBe(200);
		expect(payFetch).toHaveBeenCalledOnce();
	});

	it("throws TrustBlockedError for a scam payee in block mode", async () => {
		const probeFetch = vi.fn(async (url: unknown) => {
			if (String(url).includes("/verify")) {
				return jsonResponse({ score: 12, verdict: "BLOCKED", riskFlags: [{ severity: "high", message: "known scam" }] });
			}
			return jsonResponse({ accepts: [{ payTo: SCAM }] }, 402);
		}) as unknown as typeof fetch;
		const payFetch = vi.fn(async () => jsonResponse({ ok: true })) as unknown as typeof fetch;

		const wrapped = wrapFetchWithTrust(payFetch, { fetchImpl: probeFetch, cacheTtlMs: 0 });
		await expect(wrapped("https://api.example.com/paid")).rejects.toBeInstanceOf(TrustBlockedError);
		expect(payFetch).not.toHaveBeenCalled();
	});

	it("passes non-402 responses straight through without paying", async () => {
		const probeFetch = vi.fn(async () => jsonResponse({ ok: true }, 200)) as unknown as typeof fetch;
		const payFetch = vi.fn(async () => jsonResponse({ ok: true })) as unknown as typeof fetch;
		const wrapped = wrapFetchWithTrust(payFetch, { fetchImpl: probeFetch, cacheTtlMs: 0 });
		const res = await wrapped("https://api.example.com/free");
		expect(res.status).toBe(200);
		expect(payFetch).not.toHaveBeenCalled();
	});

	it("warn mode continues to payment despite a bad payee", async () => {
		const probeFetch = vi.fn(async (url: unknown) => {
			if (String(url).includes("/verify")) {
				return jsonResponse({ score: 12, verdict: "BLOCKED", riskFlags: [] });
			}
			return jsonResponse({ accepts: [{ payTo: SCAM }] }, 402);
		}) as unknown as typeof fetch;
		const payFetch = vi.fn(async () => jsonResponse({ ok: true })) as unknown as typeof fetch;
		const decisions: boolean[] = [];
		const wrapped = wrapFetchWithTrust(payFetch, {
			fetchImpl: probeFetch,
			cacheTtlMs: 0,
			policy: { mode: "warn" },
			onDecision: (d) => decisions.push(d.allowed),
		});
		const res = await wrapped("https://api.example.com/paid");
		expect(res.status).toBe(200);
		expect(payFetch).toHaveBeenCalledOnce();
		expect(decisions).toEqual([false]);
	});
});

describe("assertPayeesTrusted", () => {
	it("throws on the first blocked payee", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 12, verdict: "BLOCKED", riskFlags: [] }),
		) as unknown as typeof fetch;
		await expect(
			assertPayeesTrusted({ accepts: [{ payTo: SCAM }] }, { fetchImpl, cacheTtlMs: 0 }),
		).rejects.toBeInstanceOf(TrustBlockedError);
	});
});

describe("createTrustHook (x402 onBeforePaymentCreation lifecycle hook)", () => {
	function contextFor(payTo: string) {
		return {
			paymentRequired: { x402Version: 2, accepts: [{ payTo }] },
			selectedRequirements: { scheme: "exact", network: "base", payTo },
		};
	}

	it("returns void (proceed) for a trusted payee", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 90, verdict: "TRUSTED", riskFlags: [] }),
		) as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0 });
		await expect(hook(contextFor(TRUSTED))).resolves.toBeUndefined();
	});

	it("aborts via { abort: true, reason } for a blocked payee (no throw)", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 12, verdict: "BLOCKED", riskFlags: [] }),
		) as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0 });
		const result = await hook(contextFor(SCAM));
		expect(result).toEqual({ abort: true, reason: expect.stringContaining(SCAM) });
		expect((result as { reason: string }).reason).toContain("BLOCKED");
	});

	it("aborts below minScore", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 30, verdict: "CAUTION", riskFlags: [] }),
		) as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0, policy: { minScore: 50 } });
		const result = await hook(contextFor(TRUSTED));
		expect(result).toEqual({ abort: true, reason: expect.stringContaining("minScore") });
	});

	it("warn mode proceeds but reports the decision", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ score: 12, verdict: "BLOCKED", riskFlags: [] }),
		) as unknown as typeof fetch;
		const decisions: boolean[] = [];
		const hook = createTrustHook({
			fetchImpl,
			cacheTtlMs: 0,
			policy: { mode: "warn" },
			onDecision: (d) => decisions.push(d.allowed),
		});
		await expect(hook(contextFor(SCAM))).resolves.toBeUndefined();
		expect(decisions).toEqual([false]);
	});

	it("stands aside when payTo is not an EVM address", async () => {
		const fetchImpl = vi.fn() as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0 });
		await expect(hook(contextFor("solana:some-address"))).resolves.toBeUndefined();
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("fails closed in block mode when the verify API errors", async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error("network down");
		}) as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0 });
		const result = await hook(contextFor(TRUSTED));
		expect(result).toEqual({ abort: true, reason: expect.stringContaining("network down") });
	});

	it("fails open in warn mode when the verify API errors", async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error("network down");
		}) as unknown as typeof fetch;
		const hook = createTrustHook({ fetchImpl, cacheTtlMs: 0, policy: { mode: "warn" } });
		await expect(hook(contextFor(TRUSTED))).resolves.toBeUndefined();
	});
});
