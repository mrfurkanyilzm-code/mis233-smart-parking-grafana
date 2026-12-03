/** Test-only: runs the real ws-server (../../ws-server) as a child process on a loopback port. */
import { spawn } from 'child_process';
import path from 'path';

import { delay } from './fakeServer';

const SERVER_DIR = path.resolve(__dirname, '../../../../ws-server');

export interface RealServer {
  url: string;
  healthUrl: string;
  port: number;
  /** Sends SIGINT and resolves with the process exit code. */
  stop(): Promise<number | null>;
}

/** Starts the server on `port` (must be free) and resolves once /healthz answers 200. */
export async function startRealServer(port: number, historyMinutes = 30): Promise<RealServer> {
  const child = spawn(process.execPath, ['src/index.ts'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      WS_HOST: '127.0.0.1',
      WS_PORT: String(port),
      HISTORY_MINUTES: String(historyMinutes),
      SIM_SEED: '233',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let output = '';
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  let exitCode: number | null | undefined;
  void exited.then((code) => (exitCode = code));

  const healthUrl = `http://127.0.0.1:${port}/healthz`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (exitCode !== undefined) {
      throw new Error(`ws-server exited during start-up (code ${exitCode}): ${output}`);
    }
    try {
      if ((await fetch(healthUrl)).ok) {
        break;
      }
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      child.kill('SIGKILL');
      throw new Error(`ws-server did not become healthy on port ${port}: ${output}`);
    }
    await delay(100);
  }

  return {
    url: `ws://127.0.0.1:${port}/v1/stream`,
    healthUrl,
    port,
    async stop() {
      if (exitCode === undefined) {
        child.kill('SIGINT');
      }
      return exited;
    },
  };
}
