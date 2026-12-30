import type { RequestHandler } from 'express';
import { badRequest } from '../lib/http-error.js';

/**
 * Text PostgreSQL cannot store or compare: the NUL character and halves of a
 * surrogate pair (`\p{Cs}` only matches those that stand alone).
 */
// eslint-disable-next-line no-control-regex
const UNSTORABLE = /[\u0000\p{Cs}]/u;

/** Looks through a parsed value – without recursion, a body may be nested deeply. */
function containsUnstorable(value: unknown): boolean {
  const open: unknown[] = [value];
  while (open.length > 0) {
    const current = open.pop();
    if (typeof current === 'string') {
      if (UNSTORABLE.test(current)) return true;
    } else if (typeof current === 'object' && current !== null) {
      for (const entry of Object.values(current)) open.push(entry);
    }
  }
  return false;
}

/**
 * Refuses a request with such text in its path, its query or its body. It would only
 * fail in the database, and that would look like an error of the server.
 */
export const storableText: RequestHandler = (req, _res, next) => {
  let path: string;
  try {
    path = decodeURIComponent(req.path);
  } catch {
    next(badRequest('The path of the request is not encoded correctly'));
    return;
  }

  if ([path, req.query, req.body].some(containsUnstorable)) {
    next(badRequest('The request contains characters that cannot be stored'));
    return;
  }
  next();
};
