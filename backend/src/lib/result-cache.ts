interface Entry {
  version: string;
  body: Buffer;
  expiresAt: number;
}

export interface ResultCacheOptions {
  /** How much all results together may take. `0` keeps none. */
  maxBytes: number;
  /** A result is calculated again after this time, even when its version is current. */
  maxAgeMs: number;
}

/**
 * Remembers finished results as long as their version is current. When the space is
 * used up, the results that were not asked for the longest time make room.
 *
 * Requests for a result that is being calculated wait for that calculation instead of
 * starting another one.
 */
export class ResultCache {
  readonly #options: ResultCacheOptions;
  /** In the order of their last use – a `Map` keeps the order of insertion. */
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Map<string, Promise<Buffer>>();
  #bytes = 0;

  constructor(options: ResultCacheOptions) {
    this.#options = options;
  }

  get(key: string, version: string, calculate: () => Promise<Buffer>): Promise<Buffer> {
    const entry = this.#entries.get(key);
    if (entry !== undefined) {
      this.#remove(key, entry);
      if (entry.version === version && entry.expiresAt > Date.now()) {
        this.#add(key, entry);
        return Promise.resolve(entry.body);
      }
    }

    const pendingKey = `${version} ${key}`;
    const pending = this.#pending.get(pendingKey);
    if (pending !== undefined) return pending;

    const calculation = calculate()
      .then((result) => {
        // A copy of exactly these bytes: the result may be a view of a larger buffer.
        const body = Buffer.from(result);
        const outdated = this.#entries.get(key);
        if (outdated !== undefined) this.#remove(key, outdated);
        this.#add(key, { version, body, expiresAt: Date.now() + this.#options.maxAgeMs });
        return body;
      })
      .finally(() => this.#pending.delete(pendingKey));
    this.#pending.set(pendingKey, calculation);
    return calculation;
  }

  #add(key: string, entry: Entry): void {
    if (entry.body.byteLength > this.#options.maxBytes) return;

    this.#entries.set(key, entry);
    this.#bytes += entry.body.byteLength;
    for (const [oldestKey, oldest] of this.#entries) {
      if (this.#bytes <= this.#options.maxBytes) return;
      this.#remove(oldestKey, oldest);
    }
  }

  #remove(key: string, entry: Entry): void {
    this.#entries.delete(key);
    this.#bytes -= entry.body.byteLength;
  }
}
