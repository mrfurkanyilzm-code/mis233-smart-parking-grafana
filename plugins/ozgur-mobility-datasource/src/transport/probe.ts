/**
 * Connection check used by "Save & test".
 *
 * Opens a dedicated short-lived socket (independent of running queries), waits for the server hello,
 * verifies the protocol, measures one ping/pong round trip and closes the socket. It never reports
 * success without a real hello and pong from the server.
 */
import { isSupportedProtocol, parseServerMessage, pingMessage, type ServerHello } from '../protocol/messages';
import { describeClose, type SocketLike } from './MobilityConnection';

export type ProbeResult = { ok: true; hello: ServerHello; roundTripMs: number } | { ok: false; message: string };

export interface ProbeOptions {
  url: string;
  timeoutMs: number;
  createSocket?: (url: string) => SocketLike;
  now?: () => number;
}

export function probeServer(options: ProbeOptions): Promise<ProbeResult> {
  const createSocket = options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const now = options.now ?? (() => Date.now());

  return new Promise<ProbeResult>((resolve) => {
    let socket: SocketLike | null = null;
    let hello: ServerHello | null = null;
    let pingSentAt = 0;
    let settled = false;
    const nonce = `probe-${Math.floor(Math.random() * 1e9).toString(36)}`;

    const settle = (result: ProbeResult) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (socket !== null) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        try {
          socket.close(1000, 'Connection test finished');
        } catch {
          // Already closed.
        }
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      settle({
        ok: false,
        message:
          hello === null
            ? `No response from ${options.url} within ${options.timeoutMs / 1000}s. Check that the WebSocket server is running.`
            : `The server sent a hello but did not answer a ping within ${options.timeoutMs / 1000}s.`,
      });
    }, options.timeoutMs);

    try {
      socket = createSocket(options.url);
    } catch (error) {
      settle({
        ok: false,
        message: `Cannot open WebSocket: ${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }

    socket.onmessage = (event) => {
      const parsed = parseServerMessage(event.data, now());
      if (!parsed.ok) {
        settle({
          ok: false,
          message: `The server sent an invalid message (${parsed.reason}). Is this an Urban Mobility server?`,
        });
        return;
      }
      const message = parsed.message;
      if (hello === null) {
        if (message.type !== 'hello') {
          settle({ ok: false, message: `Expected a hello message first, received "${message.type}".` });
          return;
        }
        if (!isSupportedProtocol(message.hello)) {
          settle({
            ok: false,
            message: `Unsupported server protocol "${message.hello.protocol}"; this plugin requires urban-mobility.v1.`,
          });
          return;
        }
        hello = message.hello;
        pingSentAt = now();
        socket?.send(pingMessage(nonce));
        return;
      }
      if (message.type === 'pong' && message.nonce === nonce) {
        settle({ ok: true, hello, roundTripMs: Math.max(0, now() - pingSentAt) });
      }
    };
    socket.onclose = (event) => {
      settle({ ok: false, message: describeClose(event.code, event.reason, hello !== null, options.url) });
    };
    socket.onerror = () => {
      // The close event that follows carries the details.
    };
  });
}
