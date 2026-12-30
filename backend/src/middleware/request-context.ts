import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { logger } from '../lib/logger.js';
import { clientIp } from '../lib/security-log.js';

const REQUEST_ID_PATTERN = /^[\w.:-]{1,128}$/;

/** Ensures every request carries an id and echoes it back to the caller. */
export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.header('x-request-id');
  const id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
};

/** Probes ask every few seconds – as long as they succeed they are only noise. */
const HEALTH_PATH = /^\/api\/health(\/|\?|$)/;

/** Logs one line per request, also when the caller hangs up before the answer. */
export const requestLogger: RequestHandler = (req, res, next) => {
  const startedAt = process.hrtime.bigint();
  // Not known any more once the connection is closed.
  const ip = clientIp(req);

  res.on('close', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const completed = res.writableFinished;
    const quiet = completed && res.statusCode < 400 && HEALTH_PATH.test(req.originalUrl);

    logger[quiet ? 'debug' : 'info'](
      {
        requestId: res.locals.requestId,
        clientIp: ip,
        method: req.method,
        path: req.originalUrl,
        ...(completed ? { status: res.statusCode } : {}),
        durationMs: Math.round(durationMs * 100) / 100,
      },
      completed ? 'request completed' : 'request aborted by the client',
    );
  });

  next();
};
