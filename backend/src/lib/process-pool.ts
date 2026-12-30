import { fork, type ChildProcess } from 'node:child_process';
import { HttpError, serviceUnavailable, tooManyRequests, type ErrorCode } from './http-error.js';
import { logger } from './logger.js';

/** What a worker answers to a job. */
export type WorkerReply =
  | { ok: true; body: Uint8Array }
  | { ok: false; error: { status: number; code: string; message: string; details?: unknown } };

export interface ProcessPoolOptions {
  /** The module a worker process runs. It answers every message with a `WorkerReply`. */
  script: URL;
  /** How many worker processes – and so jobs – run at the same time. */
  size: number;
  /** Heap limit of one worker. A job that needs more only ends its own worker. */
  memoryMb: number;
  /** A job that takes longer is ended together with its worker. */
  timeoutMs: number;
  /** How long a key is refused after one of its jobs had to be ended. */
  cooldownMs: number;
  /** How many jobs may wait – of one key, and altogether. */
  maxQueuedPerKey: number;
  maxQueued: number;
  /** Environment variables of the workers that differ from this process. */
  env?: NodeJS.ProcessEnv;
}

interface Job {
  key: string;
  message: object;
  resolve: (body: Buffer) => void;
  reject: (error: Error) => void;
}

interface Worker {
  child: ChildProcess;
  job: Job | null;
  timeout: NodeJS.Timeout | null;
}

const TOO_EXPENSIVE = 'This tournament is too large to be evaluated right now – try again later';

/**
 * Runs expensive jobs in separate processes, so that this one keeps answering
 * every other request in the meantime.
 *
 * Processes and not worker threads: threads share the fate of their process. A
 * thread that runs out of memory can take the whole server down in spite of its
 * `resourceLimits` (V8 aborts the process when, for example, a `Map` cannot grow).
 *
 * Scheduling: jobs start in the order they arrive, but only one job per key (the
 * tournament) runs at a time. A tournament that asks for a lot therefore waits for
 * itself, and a small job of another one passes its queue.
 */
export class ProcessPool {
  readonly #options: ProcessPoolOptions;
  readonly #workers = new Set<Worker>();
  readonly #queue: Job[] = [];
  readonly #running = new Set<string>();
  readonly #refusedUntil = new Map<string, number>();
  #closed = false;

  constructor(options: ProcessPoolOptions) {
    this.#options = options;
  }

  /** Queues a job. Rejects with an `HttpError` when it is refused or fails. */
  run(key: string, message: object): Promise<Buffer> {
    if (this.#closed) return Promise.reject(serviceUnavailable('The server is shutting down'));

    const refusedUntil = this.#refusedUntil.get(key);
    if (refusedUntil !== undefined) {
      if (refusedUntil > Date.now()) return Promise.reject(serviceUnavailable(TOO_EXPENSIVE));
      this.#refusedUntil.delete(key);
    }
    if (this.#queue.length >= this.#options.maxQueued) {
      return Promise.reject(serviceUnavailable('Too many evaluations are waiting – try again later'));
    }
    if (this.#queue.filter((job) => job.key === key).length >= this.#options.maxQueuedPerKey) {
      return Promise.reject(
        tooManyRequests('Too many evaluations of this tournament are waiting – try again', 5),
      );
    }

    return new Promise((resolve, reject) => {
      this.#queue.push({ key, message, resolve, reject });
      this.#schedule();
    });
  }

  /** Ends all workers and refuses everything that has not been answered yet. */
  close(): void {
    this.#closed = true;
    for (const job of this.#queue.splice(0)) {
      job.reject(serviceUnavailable('The server is shutting down'));
    }
    for (const worker of this.#workers) worker.child.kill('SIGKILL');
  }

  /** Hands waiting jobs to free workers; workers are started when they are needed. */
  #schedule(): void {
    while (!this.#closed) {
      const index = this.#queue.findIndex((job) => !this.#running.has(job.key));
      if (index === -1) return;

      let worker = [...this.#workers].find((candidate) => candidate.job === null);
      if (worker === undefined) {
        if (this.#workers.size >= this.#options.size) return;
        worker = this.#start();
      }

      const [job] = this.#queue.splice(index, 1);
      if (job !== undefined) this.#assign(worker, job);
    }
  }

  #assign(worker: Worker, job: Job): void {
    worker.job = job;
    this.#running.add(job.key);
    worker.timeout = setTimeout(() => {
      logger.warn({ key: job.key }, 'evaluation took too long – ending its worker');
      this.#lost(worker);
    }, this.#options.timeoutMs);
    // A failed send means that the worker is gone.
    worker.child.send(job.message, (error) => {
      if (error) this.#lost(worker);
    });
  }

  #start(): Worker {
    const child = fork(this.#options.script, [], {
      env: { ...process.env, ...this.#options.env },
      // The flags of this process carry the TypeScript loader during development.
      // A debugger port cannot be shared.
      execArgv: [
        ...process.execArgv.filter((flag) => !flag.startsWith('--inspect')),
        `--max-old-space-size=${this.#options.memoryMb}`,
      ],
      // Lets an answer travel as bytes instead of JSON in JSON.
      serialization: 'advanced',
    });
    const worker: Worker = { child, job: null, timeout: null };
    this.#workers.add(worker);

    child.on('message', (reply) => this.#finish(worker, reply as WorkerReply));
    child.on('exit', () => this.#lost(worker));
    child.on('error', (error) => {
      logger.error({ err: error }, 'worker process failed');
      this.#lost(worker);
    });
    return worker;
  }

  /** Takes the job off a worker. */
  #release(worker: Worker): Job | null {
    const { job } = worker;
    if (worker.timeout !== null) clearTimeout(worker.timeout);
    worker.timeout = null;
    worker.job = null;
    if (job !== null) this.#running.delete(job.key);
    return job;
  }

  #finish(worker: Worker, reply: WorkerReply): void {
    // The answer of a worker that was given up in the meantime.
    if (!this.#workers.has(worker)) return;

    const job = this.#release(worker);
    if (reply.ok) {
      const { buffer, byteOffset, byteLength } = reply.body;
      job?.resolve(Buffer.from(buffer as ArrayBuffer, byteOffset, byteLength));
    } else {
      const { status, code, message, details } = reply.error;
      job?.reject(new HttpError(status, code as ErrorCode, message, details));
    }
    this.#schedule();
  }

  /** A worker died or is given up: its job fails, and its key has to wait. */
  #lost(worker: Worker): void {
    if (!this.#workers.delete(worker)) return;

    worker.child.kill('SIGKILL');
    const job = this.#release(worker);
    if (job !== null) {
      this.#refuse(job.key);
      logger.error({ key: job.key }, 'evaluation ended without a result');
      job.reject(serviceUnavailable(TOO_EXPENSIVE));
    }
    this.#schedule();
  }

  /**
   * Repeating a job that was too expensive would only cost the others a worker
   * again, so everything of its key is refused for a while.
   */
  #refuse(key: string): void {
    const now = Date.now();
    for (const [other, until] of this.#refusedUntil) {
      if (until <= now) this.#refusedUntil.delete(other);
    }
    this.#refusedUntil.set(key, now + this.#options.cooldownMs);

    for (let index = this.#queue.length - 1; index >= 0; index -= 1) {
      if (this.#queue[index]?.key !== key) continue;
      const [job] = this.#queue.splice(index, 1);
      job?.reject(serviceUnavailable(TOO_EXPENSIVE));
    }
  }
}
