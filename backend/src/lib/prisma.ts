import { PrismaClient } from '@prisma/client';
import { isProduction } from '../config/env.js';
import { logger } from './logger.js';

// Reuse a single client across hot reloads (tsx watch) and test files.
const globalForPrisma = globalThis as unknown as { __skatisPrisma?: PrismaClient };

/** A client whose messages go through the logger instead of straight to the output. */
function createClient(): PrismaClient {
  const client = new PrismaClient({
    log: [
      { emit: 'event', level: 'warn' },
      { emit: 'event', level: 'error' },
    ],
  });
  // Only warnings: an error is thrown as well, and whoever handles it decides
  // whether it is one – a violated unique index can be an ordinary `409`.
  client.$on('warn', ({ message, target }) => logger.warn({ target, detail: message }, 'prisma'));
  client.$on('error', ({ message, target }) => logger.warn({ target, detail: message }, 'prisma'));
  return client;
}

export const prisma = globalForPrisma.__skatisPrisma ?? createClient();

if (!isProduction) {
  globalForPrisma.__skatisPrisma = prisma;
}
