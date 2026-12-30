import { Buffer } from 'node:buffer';
import process from 'node:process';
import { setTimeout } from 'node:timers';

// A worker for process-pool.test.ts: does what the message asks for.
process.on('disconnect', () => process.exit());
process.on('message', ({ act, ms, value }) => {
  if (act === 'spin') for (;;);
  if (act === 'oom') for (const map = new Map(); ; ) map.set(map.size, map.size);
  if (act === 'fail') {
    process.send({ ok: false, error: { status: 404, code: 'NOT_FOUND', message: 'nope' } });
    return;
  }
  setTimeout(() => process.send({ ok: true, body: Buffer.from(String(value)) }), ms ?? 0);
});
