/**
 * Entry point: loads configuration, starts the server and handles graceful shutdown.
 *
 *   npm run dev     # TypeScript source with file watching (Node 24 type stripping)
 *   npm start       # compiled JavaScript from dist/ (run `npm run build` first)
 */
import { ConfigError, loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { createMobilityServer } from './server/app.ts';

let loaded;
try {
  loaded = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}

const { config, warnings } = loaded;
const logger = createLogger({ level: config.logLevel });
for (const message of warnings) {
  logger.warn('config_warning', { message });
}

const server = createMobilityServer(config, { logger });
let shuttingDown = false;

async function shutdown(reason: string, exitCode: number): Promise<void> {
  if (shuttingDown) {
    logger.warn('forced_exit', { reason });
    process.exit(1);
  }
  shuttingDown = true;
  logger.info('shutdown_requested', { reason });
  try {
    await server.stop();
  } catch (error) {
    logger.error('shutdown_failed', { error });
    exitCode = 1;
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => void shutdown('SIGINT', 0));
process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('uncaughtException', (error) => {
  logger.error('uncaught_exception', { error });
  void shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', { error: reason instanceof Error ? reason : String(reason) });
  void shutdown('unhandledRejection', 1);
});

try {
  await server.start();
} catch (error) {
  logger.error('start_failed', { error });
  process.exit(1);
}
