import { tooManyRequests } from '../lib/http-error.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/** Cleanup kicks in when the map grows beyond this size. */
const CLEANUP_THRESHOLD = 10_000;

/** Drops the buckets whose window is over – only once the map got big. */
function sweep(buckets: Map<string, Bucket>, now: number): void {
  if (buckets.size <= CLEANUP_THRESHOLD) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function retryAfterSeconds(bucket: Bucket, now: number): number {
  return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
}

/** One attempt that was let through – see {@link AttemptLimiter}. */
export interface Attempt {
  /** The attempt was fine after all, so it does not count. */
  release(): void;
}

/**
 * Counts attempts per key and refuses further ones once `max` of them failed
 * within the window.
 *
 * It counts per **target** – the tournament whose password is being tried – and so
 * caps the number of guesses no matter where they come
 * from. Every attempt is counted when it starts and given back when it turns
 * out to be right: a burst of parallel guesses cannot slip through before the
 * first of them is counted, and people who know the password never use the
 * limit up.
 *
 * `max <= 0` disables it. The state is per process, so with several instances the
 * effective limit is multiplied by their number.
 */
export interface AttemptLimiter {
  /** Counts an attempt for `key`. Throws `429` when the key is used up. */
  begin(key: string, now?: number): Attempt;
}

export function attemptLimiter(max: number, windowMs: number): AttemptLimiter {
  const buckets = new Map<string, Bucket>();
  const unlimited: Attempt = { release: () => undefined };

  return {
    begin(key, now = Date.now()) {
      if (max <= 0) return unlimited;

      let bucket = buckets.get(key);
      if (bucket === undefined || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
        sweep(buckets, now);
      }

      if (bucket.count >= max) {
        const seconds = retryAfterSeconds(bucket, now);
        throw tooManyRequests(
          `Too many failed attempts – try again in ${seconds} seconds`,
          seconds,
        );
      }

      bucket.count += 1;
      const counted = bucket;
      let released = false;

      return {
        release() {
          if (released) return;
          released = true;
          counted.count = Math.max(0, counted.count - 1);
        },
      };
    },
  };
}
