import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { clientIp } from '../lib/security-log.js';

interface ErrorResponseBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

interface MappedError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

/** An error of Express or its body parser that says the request was at fault. */
function requestErrorStatus(error: unknown): number | null {
  if (!(error instanceof Error)) return null;
  const { status } = error as Error & { status?: unknown };
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

function mapZodError(error: ZodError): MappedError {
  return {
    status: 422,
    code: 'VALIDATION_ERROR',
    message: 'Request validation failed',
    details: {
      issues: error.issues.map((issue) => ({
        path: issue.path.join('.') || '(root)',
        code: issue.code,
        message: issue.message,
      })),
    },
  };
}

function mapPrismaError(error: Prisma.PrismaClientKnownRequestError): MappedError {
  switch (error.code) {
    case 'P2002':
      return {
        status: 409,
        code: 'CONFLICT',
        message: 'A resource with these values already exists',
      };
    case 'P2025':
      return { status: 404, code: 'NOT_FOUND', message: 'Resource not found' };
    case 'P2003':
      return {
        status: 409,
        code: 'CONFLICT',
        message: 'The operation violates a relational constraint',
      };
    default:
      return { status: 500, code: 'INTERNAL_ERROR', message: 'Database error' };
  }
}

/** The status and the envelope an error is answered with. */
export function mapError(error: unknown): MappedError {
  if (error instanceof HttpError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }

  if (error instanceof ZodError) {
    return mapZodError(error);
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return mapPrismaError(error);
  }

  if (error instanceof Prisma.PrismaClientInitializationError) {
    return { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Database is unavailable' };
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    return { status: 500, code: 'INTERNAL_ERROR', message: 'Database query validation failed' };
  }

  switch (requestErrorStatus(error)) {
    case null:
      break;
    case 413:
      return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
    case 415:
      return {
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'The charset or encoding of the request body is not supported',
      };
    default:
      return {
        status: 400,
        code: 'BAD_REQUEST',
        message:
          (error as { type?: unknown }).type === 'entity.parse.failed'
            ? 'Malformed JSON request body'
            : 'Malformed request',
      };
  }

  return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' };
}

/** The wait a `429` announces in its details (see `tooManyRequests`). */
function retryAfterSeconds(status: number, details: unknown): number | null {
  if (status !== 429 || typeof details !== 'object' || details === null) return null;

  const { retryAfterSeconds: seconds } = details as { retryAfterSeconds?: unknown };
  return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : null;
}

/** Central error handler – converts every thrown value into the error envelope. */
export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const { status, code, message, details } = mapError(error);
  const requestId = res.locals.requestId as string | undefined;

  const context = {
    requestId,
    clientIp: clientIp(req),
    method: req.method,
    path: req.originalUrl,
    status,
    code,
  };
  if (status >= 500) {
    logger.error({ ...context, err: error as unknown }, 'request failed');
  } else {
    logger.warn({ ...context, reason: message }, 'request rejected');
  }

  const retryAfter = retryAfterSeconds(status, details);
  if (retryAfter !== null && !res.hasHeader('Retry-After')) {
    res.setHeader('Retry-After', String(retryAfter));
  }

  const body: ErrorResponseBody = { error: { code, message, requestId } };
  if (details !== undefined) {
    body.error.details = details;
  }

  res.status(status).json(body);
};
