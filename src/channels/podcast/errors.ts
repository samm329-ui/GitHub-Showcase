import type { PodcastErrorCode } from "./types.js";

export class PodcastError extends Error {
  override name = "PodcastError";
  constructor(
    readonly code: PodcastErrorCode,
    message: string,
    readonly diagnostic: string | null = null,
    readonly retryable = false,
    readonly resumeEligible = false
  ) {
    super(message);
  }
}

export function isTransientMessage(text: string): boolean {
  return /timed?\s*out|timeout|connection reset|ECONNRESET|ETIMEDOUT|HTTP[/ ]?(408|429|5\d\d)\b|\b(408|429|503|502|504)\b/i.test(text);
}

/**
 * Retry-After handling (spec §9.1): honoured up to the cap; above the cap
 * the retry sequence aborts as a resumable RATE_LIMITED failure.
 * `headerValue` is seconds or an HTTP-date string.
 */
export function computeRetryWaitMs(
  headerValue: string | null,
  fallbackMs: number,
  capSeconds: number
): { waitMs: number; exceeded: boolean } {
  if (!headerValue) return { waitMs: fallbackMs, exceeded: false };
  let ms: number | null = null;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) ms = Math.round(seconds * 1000);
  else {
    const date = Date.parse(headerValue);
    if (Number.isFinite(date)) ms = Math.max(0, date - Date.now());
  }
  if (ms === null) return { waitMs: fallbackMs, exceeded: false };
  if (ms > capSeconds * 1000) return { waitMs: ms, exceeded: true };
  return { waitMs: ms, exceeded: false };
}

export const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** 3 attempts total: immediate, +1s, +2s scheduled waits (spec §9.1). */
export async function withTransientRetry<T>(
  op: () => Promise<T>,
  opts: {
    sleep?: (ms: number) => Promise<void>;
    maxAttempts?: number;
    maxRetryWaitSeconds?: number;
    retryAfterMs?: () => number | null;
    classify?: (e: unknown) => boolean;
  } = {}
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  const maxAttempts = opts.maxAttempts ?? 3;
  const cap = opts.maxRetryWaitSeconds ?? 30;
  const classify = opts.classify ?? ((e: unknown) => e instanceof PodcastError ? e.retryable : isTransientMessage(e instanceof Error ? e.message : String(e)));
  let last: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await op();
    } catch (e) {
      last = e;
      if (attempt >= maxAttempts || !classify(e)) throw e;
      const scheduled = attempt === 1 ? 1000 : 2000;
      let waitMs = scheduled;
      const ra = opts.retryAfterMs?.();
      if (ra !== null && ra !== undefined) {
        if (ra > cap * 1000) {
          throw new PodcastError(
            "RATE_LIMITED",
            `Retry-After ${Math.round(ra / 1000)}s exceeds cap ${cap}s; aborting retries (resumable)`,
            `retryAfterMs=${ra} capSeconds=${cap}`,
            false,
            true
          );
        }
        waitMs = ra;
      }
      await sleep(waitMs);
    }
  }
  throw last;
}
