/**
 * Urban Mobility WebSocket server.
 *
 * - HTTP: GET /healthz (JSON status). Any other path: 404; plain HTTP on the stream path: 426.
 * - WebSocket: /v1/stream, protocol urban-mobility.v1 (see docs/PROTOCOL.md).
 * - One shared simulation world, advanced by one timer; subscriptions only sample it.
 * - Upgrade requests are rejected over HTTP before the handshake when the path, origin or
 *   capacity check fails (404 / 403 / 503).
 */
import { randomUUID } from 'node:crypto';
import { STATUS_CODES, createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';

import { CONTRACT_VERSION, DISTRICTS, LOTS, PROTOCOL_ID, type District, type Observation } from '../contract/observation.ts';
import { HEALTH_PATH, WS_PATH, type ServerConfig } from '../config.ts';
import type { Logger } from '../logger.ts';
import {
  CLOSE_CODES,
  type ErrorCode,
  type HelloMessage,
  type HistoryMessage,
  type ObservationsMessage,
  type PongMessage,
  type ServerMessage,
  type SubscribeMessage,
} from '../protocol/messages.ts';
import { parseClientMessage } from '../protocol/parse.ts';
import { SimulationWorld } from '../simulation/engine.ts';
import { DEFAULT_MAX_CATCH_UP_STEPS } from '../simulation/config.ts';
import { HistoryStore, attachHistoryRecorder } from '../simulation/history.ts';
import { HISTORY_RESOLUTION_MS, ALLOWED_INTERVALS_MS, TICK_MS, isSampleTick } from '../simulation/schedule.ts';
import { DATA_PROVENANCE, SERVER_VERSION } from '../version.ts';
import { TokenBucket } from './rateLimit.ts';
import { WorldClock } from './worldClock.ts';

export interface ServerDependencies {
  logger: Logger;
  /** Wall clock (epoch ms). Injectable for tests. */
  now?: () => number;
}

export interface ServerAddress {
  host: string;
  port: number;
  /** ws:// URL of the stream endpoint. */
  streamUrl: string;
  /** http:// URL of the health endpoint. */
  healthUrl: string;
}

export interface ServerStats {
  state: ServerState;
  clients: number;
  liveSubscriptions: number;
  droppedMessages: number;
  /** Connections closed because the client did not read its data (maxBufferedBytes). */
  overloadDisconnects: number;
  worldListeners: number;
  clockRunning: boolean;
  heartbeatRunning: boolean;
}

export interface MobilityServer {
  start(): Promise<ServerAddress>;
  stop(): Promise<void>;
  stats(): ServerStats;
}

type ServerState = 'idle' | 'starting' | 'running' | 'stopping' | 'stopped';

interface LiveSubscription {
  id: string;
  intervalMs: number;
  districts: ReadonlySet<District> | null;
  /** Cache key for the filtered observation list of one tick. */
  filterKey: string;
}

interface ClientSession {
  id: string;
  ws: WebSocket;
  origin: string | null;
  connectedAt: number;
  subscriptions: Map<string, LiveSubscription>;
  bucket: TokenBucket;
  isAlive: boolean;
  dropped: number;
  lastRateLimitNoticeAt: number;
  /** Set once the connection is being closed for exceeding maxBufferedBytes. */
  overloadTimer: NodeJS.Timeout | null;
}

const RATE_LIMIT_NOTICE_INTERVAL_MS = 1000;
/**
 * A client that does not read cannot receive a close frame either, so an overloaded connection is
 * terminated (its buffers released) if the close handshake has not finished after this delay.
 */
const OVERLOAD_TERMINATE_MS = 1000;

export function createMobilityServer(config: ServerConfig, deps: ServerDependencies): MobilityServer {
  const { logger } = deps;
  const now = deps.now ?? Date.now;

  let state: ServerState = 'idle';
  let startedAt = 0;
  let droppedMessages = 0;
  let overloadDisconnects = 0;
  const sessions = new Set<ClientSession>();

  let world: SimulationWorld | null = null;
  let history: HistoryStore | null = null;
  let clock: WorldClock | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  const detachers: Array<() => void> = [];
  const allowedOrigins = new Set(config.allowedOrigins);

  const httpServer: Server = createServer(handleHttp);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: config.maxPayloadBytes,
    perMessageDeflate: false,
  });
  httpServer.on('upgrade', handleUpgrade);
  httpServer.on('clientError', (_error, socket) => socket.destroy());

  // ---- Lifecycle --------------------------------------------------------------------------------

  async function start(): Promise<ServerAddress> {
    if (state !== 'idle') {
      throw new Error(`Server cannot be started from state "${state}"`);
    }
    state = 'starting';

    const startMs = now();
    const historyStartMs =
      Math.floor((startMs - config.historyMinutes * 60_000) / HISTORY_RESOLUTION_MS) * HISTORY_RESOLUTION_MS;
    // The start-up back-fill is deliberate, so the catch-up guard (meant for runtime clock gaps) must
    // allow it: up to historyMinutes·60 steps plus the seconds elapsed in the current minute.
    const backfillSteps = Math.ceil((startMs - historyStartMs) / TICK_MS);
    world = new SimulationWorld({
      seed: config.seed,
      startMs: historyStartMs,
      maxCatchUpSteps: Math.max(DEFAULT_MAX_CATCH_UP_STEPS, backfillSteps),
    });
    history = HistoryStore.forMinutes(config.historyMinutes + 1, world.lotCount);
    detachers.push(attachHistoryRecorder(world, history));

    const backfillStarted = performance.now();
    const backfill = world.advanceTo(startMs);
    const backfillMs = Math.round(performance.now() - backfillStarted);
    if (backfill.reanchored) {
      state = 'stopped';
      cleanupTimersAndListeners();
      throw new Error(`History back-fill of ${backfillSteps} steps was not performed (catch-up limit exceeded)`);
    }

    detachers.push(world.onTick(fanOut));

    try {
      await listen();
    } catch (error) {
      state = 'stopped';
      cleanupTimersAndListeners();
      throw error;
    }

    clock = new WorldClock(
      world,
      {
        onAdvance: (result) => {
          if (result.reanchored) {
            logger.warn('world_reanchored', { tick: world?.currentTime, reason: 'clock gap exceeded catch-up limit' });
          }
        },
        onError: (error) => logger.error('tick_failed', { error }),
      },
      now
    );
    clock.start();
    heartbeat = setInterval(checkHeartbeats, config.heartbeatIntervalMs);
    startedAt = now();
    state = 'running';

    const address = currentAddress();
    logger.info('server_started', {
      host: address.host,
      port: address.port,
      streamUrl: address.streamUrl,
      healthUrl: address.healthUrl,
      provenance: DATA_PROVENANCE,
      seed: config.seed,
      historyMinutes: config.historyMinutes,
      historyRecords: history.size,
      backfillMs,
      allowedOrigins: config.allowedOrigins,
      allowMissingOrigin: config.allowMissingOrigin,
      maxClients: config.maxClients,
    });
    return address;
  }

  function listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const onError = (error: NodeJS.ErrnoException): void => {
        httpServer.off('listening', onListening);
        if (error.code === 'EADDRINUSE') {
          reject(new Error(`Port ${config.port} on ${config.host} is already in use (EADDRINUSE)`));
        } else {
          reject(error);
        }
      };
      const onListening = (): void => {
        httpServer.off('error', onError);
        httpServer.on('error', (error) => logger.error('http_server_error', { error }));
        resolve();
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(config.port, config.host);
    });
  }

  async function stop(): Promise<void> {
    if (state === 'stopped' || state === 'stopping') {
      return;
    }
    const wasListening = state === 'running';
    state = 'stopping';
    logger.info('server_stopping', { clients: sessions.size });

    cleanupTimersAndListeners();

    for (const session of sessions) {
      session.subscriptions.clear();
      session.ws.close(CLOSE_CODES.goingAway, 'Server shutting down');
    }
    await waitForSessionsToClose(config.shutdownTimeoutMs);
    for (const session of sessions) {
      session.ws.terminate();
    }
    sessions.clear();

    await new Promise<void>((resolve) => wss.close(() => resolve()));
    if (wasListening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
    }
    state = 'stopped';
    logger.info('server_stopped', {});
  }

  function cleanupTimersAndListeners(): void {
    clock?.stop();
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    while (detachers.length > 0) {
      detachers.pop()?.();
    }
  }

  function waitForSessionsToClose(timeoutMs: number): Promise<void> {
    if (sessions.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const deadline = setTimeout(finish, timeoutMs);
      const poll = setInterval(() => {
        if (sessions.size === 0) {
          finish();
        }
      }, 20);
      function finish(): void {
        clearTimeout(deadline);
        clearInterval(poll);
        resolve();
      }
    });
  }

  function stats(): ServerStats {
    let liveSubscriptions = 0;
    for (const session of sessions) {
      liveSubscriptions += session.subscriptions.size;
    }
    return {
      state,
      clients: sessions.size,
      liveSubscriptions,
      droppedMessages,
      overloadDisconnects,
      worldListeners: world?.listenerCount ?? 0,
      clockRunning: clock?.running ?? false,
      heartbeatRunning: heartbeat !== null,
    };
  }

  function currentAddress(): ServerAddress {
    const info = httpServer.address() as AddressInfo;
    const host = info.family === 'IPv6' ? `[${info.address}]` : info.address;
    return {
      host: info.address,
      port: info.port,
      streamUrl: `ws://${host}:${info.port}${WS_PATH}`,
      healthUrl: `http://${host}:${info.port}${HEALTH_PATH}`,
    };
  }

  // ---- HTTP -------------------------------------------------------------------------------------

  function handleHttp(req: IncomingMessage, res: ServerResponse): void {
    const path = requestPath(req);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    if (path === HEALTH_PATH) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        return sendJson(res, 405, { error: 'Method Not Allowed' }, false);
      }
      const healthy = state === 'running';
      return sendJson(res, healthy ? 200 : 503, healthBody(), req.method === 'HEAD');
    }
    if (path === WS_PATH) {
      res.setHeader('Upgrade', 'websocket');
      return sendJson(res, 426, { error: 'Upgrade Required', hint: 'Connect with a WebSocket client' }, false);
    }
    return sendJson(res, 404, { error: 'Not Found' }, false);
  }

  function healthBody(): Record<string, unknown> {
    const current = stats();
    return {
      status: state === 'running' ? 'ok' : state,
      service: 'urban-mobility-ws-server',
      serverVersion: SERVER_VERSION,
      protocol: PROTOCOL_ID,
      contractVersion: CONTRACT_VERSION,
      provenance: DATA_PROVENANCE,
      uptimeS: state === 'running' ? Math.round((now() - startedAt) / 1000) : 0,
      clients: current.clients,
      liveSubscriptions: current.liveSubscriptions,
      droppedMessages: current.droppedMessages,
      overloadDisconnects: current.overloadDisconnects,
      simulation: {
        seed: config.seed,
        currentTime: world?.currentTime ?? null,
        lots: world?.lotCount ?? 0,
        tickMs: TICK_MS,
      },
      history: {
        windowMinutes: config.historyMinutes,
        size: history?.size ?? 0,
        oldestMs: history?.oldestMs ?? null,
        newestMs: history?.newestMs ?? null,
      },
      memory: memoryBody(),
    };
  }

  /** Process memory for long-running observation (bytes). */
  function memoryBody(): { rssBytes: number; heapUsedBytes: number; heapTotalBytes: number } {
    const usage = process.memoryUsage();
    return { rssBytes: usage.rss, heapUsedBytes: usage.heapUsed, heapTotalBytes: usage.heapTotal };
  }

  function sendJson(res: ServerResponse, status: number, body: unknown, headOnly: boolean): void {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
    });
    res.end(headOnly ? undefined : text);
  }

  // ---- WebSocket upgrade and connections --------------------------------------------------------

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;

    if (requestPath(req) !== WS_PATH) {
      return rejectUpgrade(socket, 404, 'unknown_path', origin);
    }
    if (state !== 'running') {
      return rejectUpgrade(socket, 503, 'not_running', origin);
    }
    if (origin === null ? !config.allowMissingOrigin : !allowedOrigins.has(origin)) {
      return rejectUpgrade(socket, 403, 'origin_not_allowed', origin);
    }
    if (sessions.size >= config.maxClients) {
      return rejectUpgrade(socket, 503, 'capacity_reached', origin);
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req, origin));
  }

  function rejectUpgrade(socket: Duplex, status: number, reason: string, origin: string | null): void {
    logger.warn('connection_rejected', { status, reason, origin });
    const body = `${STATUS_CODES[status] ?? 'Error'}: ${reason}`;
    socket.end(
      `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}\r\n` +
        'Connection: close\r\nContent-Type: text/plain; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
    );
  }

  function onConnection(ws: WebSocket, req: IncomingMessage, origin: string | null): void {
    const session: ClientSession = {
      id: randomUUID().slice(0, 8),
      ws,
      origin,
      connectedAt: now(),
      subscriptions: new Map(),
      bucket: new TokenBucket(config.rateLimit.capacity, config.rateLimit.refillPerSecond, now),
      isAlive: true,
      dropped: 0,
      lastRateLimitNoticeAt: 0,
      overloadTimer: null,
    };
    sessions.add(session);
    logger.info('client_connected', {
      clientId: session.id,
      origin,
      remoteAddress: req.socket.remoteAddress,
      clients: sessions.size,
    });

    ws.on('pong', () => {
      session.isAlive = true;
    });
    ws.on('message', (data, isBinary) => handleMessage(session, data, isBinary));
    ws.on('error', (error) => logger.warn('client_socket_error', { clientId: session.id, error }));
    ws.on('close', (code, reason) => {
      if (session.overloadTimer !== null) {
        clearTimeout(session.overloadTimer);
        session.overloadTimer = null;
      }
      const subscriptions = session.subscriptions.size;
      session.subscriptions.clear();
      sessions.delete(session);
      logger.info('client_disconnected', {
        clientId: session.id,
        code,
        reason: reason.toString('utf8').slice(0, 120),
        removedSubscriptions: subscriptions,
        durationMs: now() - session.connectedAt,
        droppedMessages: session.dropped,
        clients: sessions.size,
      });
    });

    send(session, helloMessage(), false);
  }

  function helloMessage(): HelloMessage {
    return {
      v: 1,
      type: 'hello',
      protocol: PROTOCOL_ID,
      serverVersion: SERVER_VERSION,
      contractVersion: CONTRACT_VERSION,
      provenance: DATA_PROVENANCE,
      districts: DISTRICTS,
      lots: LOTS,
      limits: {
        tickMs: TICK_MS,
        allowedIntervalsMs: ALLOWED_INTERVALS_MS,
        historyResolutionMs: HISTORY_RESOLUTION_MS,
        historyWindowMinutes: config.historyMinutes,
        maxSubscriptions: config.maxSubscriptionsPerClient,
        maxHistoryRows: config.maxHistoryRows,
        maxPayloadBytes: config.maxPayloadBytes,
      },
      history: { oldestMs: history?.oldestMs ?? null, newestMs: history?.newestMs ?? null },
      serverTime: now(),
    };
  }

  // ---- Client messages --------------------------------------------------------------------------

  function handleMessage(session: ClientSession, data: RawData, isBinary: boolean): void {
    if (!session.bucket.tryRemove()) {
      const current = now();
      if (current - session.lastRateLimitNoticeAt >= RATE_LIMIT_NOTICE_INTERVAL_MS) {
        session.lastRateLimitNoticeAt = current;
        sendError(session, 'RATE_LIMITED', 'Too many messages; slow down');
        logger.warn('client_rate_limited', { clientId: session.id });
      }
      return;
    }
    if (isBinary) {
      sendError(session, 'BAD_MESSAGE', 'Binary frames are not supported; send JSON text');
      return;
    }

    const parsed = parseClientMessage(rawDataToString(data), { maxHistoryRows: config.maxHistoryRows });
    if (!parsed.ok) {
      logger.debug('protocol_error', { clientId: session.id, code: parsed.code });
      sendError(session, parsed.code, parsed.message, parsed.subscriptionId);
      return;
    }

    try {
      const message = parsed.message;
      switch (message.type) {
        case 'ping': {
          const pong: PongMessage = { v: 1, type: 'pong', nonce: message.nonce, serverTime: now() };
          send(session, pong, false);
          return;
        }
        case 'unsubscribe':
          handleUnsubscribe(session, message.id);
          return;
        case 'subscribe':
          handleSubscribe(session, message);
          return;
      }
    } catch (error) {
      logger.error('message_handler_failed', { clientId: session.id, error });
      sendError(session, 'INTERNAL_ERROR', 'The server could not process the message');
    }
  }

  function handleSubscribe(session: ClientSession, message: SubscribeMessage): void {
    if (session.subscriptions.has(message.id)) {
      sendError(session, 'DUPLICATE_SUBSCRIPTION', `Subscription "${message.id}" already exists`, message.id);
      return;
    }
    if (message.mode === 'live' && session.subscriptions.size >= config.maxSubscriptionsPerClient) {
      sendError(
        session,
        'TOO_MANY_SUBSCRIPTIONS',
        `At most ${config.maxSubscriptionsPerClient} live subscriptions per connection`,
        message.id
      );
      return;
    }
    const intervalMs = message.mode === 'live' ? (message.intervalMs as number) : null;

    send(
      session,
      {
        v: 1,
        type: 'subscribed',
        subscriptionId: message.id,
        mode: message.mode,
        districts: message.districts,
        intervalMs,
      },
      false
    );

    if (message.history) {
      send(session, historyMessage(message), false);
    }

    if (message.mode === 'live' && intervalMs !== null) {
      const districts = message.districts === 'all' ? null : new Set(message.districts);
      const subscription: LiveSubscription = {
        id: message.id,
        intervalMs,
        districts,
        filterKey: districts === null ? '*' : [...districts].sort().join(','),
      };
      session.subscriptions.set(message.id, subscription);
      // Send the current state immediately so clients do not wait a full interval for data.
      if (world !== null) {
        const current: ObservationsMessage = {
          v: 1,
          type: 'observations',
          subscriptionId: message.id,
          observations: filterObservations(world.currentObservations(), districts),
        };
        send(session, current, false);
      }
    }

    logger.info('subscription_created', {
      clientId: session.id,
      subscriptionId: message.id,
      mode: message.mode,
      intervalMs,
      districts: message.districts,
      history: message.history ?? null,
    });
  }

  function historyMessage(message: SubscribeMessage): HistoryMessage {
    const request = message.history as NonNullable<SubscribeMessage['history']>;
    const maxRows = request.maxRows ?? config.defaultHistoryRows;
    const toMs = Math.min(request.toMs, now());
    const result =
      history === null || request.fromMs > toMs
        ? { observations: [], truncated: false, matched: 0, oldestMs: history?.oldestMs ?? null, newestMs: history?.newestMs ?? null }
        : history.query({ fromMs: request.fromMs, toMs, districts: message.districts, maxRows });
    return {
      v: 1,
      type: 'history',
      subscriptionId: message.id,
      mode: message.mode,
      requested: { fromMs: request.fromMs, toMs: request.toMs, maxRows },
      available: { fromMs: result.oldestMs, toMs: result.newestMs },
      truncated: result.truncated,
      matched: result.matched,
      observations: result.observations,
    };
  }

  function handleUnsubscribe(session: ClientSession, id: string): void {
    if (!session.subscriptions.delete(id)) {
      sendError(session, 'UNKNOWN_SUBSCRIPTION', `No live subscription with id "${id}"`, id);
      return;
    }
    send(session, { v: 1, type: 'unsubscribed', subscriptionId: id }, false);
    logger.info('subscription_removed', { clientId: session.id, subscriptionId: id });
  }

  // ---- Live fan-out -----------------------------------------------------------------------------

  function fanOut(tickMs: number, observations: readonly Observation[]): void {
    // Serialise each distinct district filter once per tick, however many subscribers share it.
    const serialised = new Map<string, string>();
    for (const session of sessions) {
      for (const subscription of session.subscriptions.values()) {
        if (!isSampleTick(tickMs, subscription.intervalMs)) {
          continue;
        }
        let payload = serialised.get(subscription.filterKey);
        if (payload === undefined) {
          payload = JSON.stringify(filterObservations(observations, subscription.districts));
          serialised.set(subscription.filterKey, payload);
        }
        sendRaw(
          session,
          `{"v":1,"type":"observations","subscriptionId":${JSON.stringify(subscription.id)},"observations":${payload}}`,
          true
        );
      }
    }
  }

  function filterObservations(
    observations: readonly Observation[],
    districts: ReadonlySet<District> | null
  ): readonly Observation[] {
    return districts === null ? observations : observations.filter((o) => districts.has(o.district));
  }

  function checkHeartbeats(): void {
    for (const session of sessions) {
      if (!session.isAlive) {
        logger.warn('heartbeat_timeout', { clientId: session.id });
        session.ws.terminate();
        continue;
      }
      session.isAlive = false;
      try {
        session.ws.ping();
      } catch (error) {
        logger.warn('heartbeat_ping_failed', { clientId: session.id, error });
      }
    }
  }

  // ---- Sending ----------------------------------------------------------------------------------

  function send(session: ClientSession, message: ServerMessage, droppable: boolean): void {
    sendRaw(session, JSON.stringify(message), droppable);
  }

  function sendError(session: ClientSession, code: ErrorCode, message: string, subscriptionId?: string): void {
    const payload: ServerMessage =
      subscriptionId === undefined
        ? { v: 1, type: 'error', code, message }
        : { v: 1, type: 'error', code, message, subscriptionId };
    send(session, payload, false);
  }

  /**
   * Sends text unless the socket is closed. Droppable live updates are skipped under backpressure;
   * any other message that would take the client's unsent data above maxBufferedBytes closes the
   * connection instead, so memory per client stays bounded and replies are never silently cut.
   */
  function sendRaw(session: ClientSession, text: string, droppable: boolean): void {
    const { ws } = session;
    if (ws.readyState !== ws.OPEN) {
      return;
    }
    if (!droppable) {
      const pendingBytes = Buffer.byteLength(text);
      if (ws.bufferedAmount + pendingBytes > config.maxBufferedBytes) {
        disconnectOverloaded(session, pendingBytes);
        return;
      }
    }
    if (droppable && ws.bufferedAmount > config.backpressureBytes) {
      session.dropped++;
      droppedMessages++;
      if (session.dropped === 1 || session.dropped % 100 === 0) {
        logger.warn('backpressure_drop', { clientId: session.id, dropped: session.dropped, buffered: ws.bufferedAmount });
      }
      return;
    }
    try {
      ws.send(text);
    } catch (error) {
      logger.warn('send_failed', { clientId: session.id, error });
    }
  }

  /** Closes a connection whose client does not read its data; terminates it if the close stalls. */
  function disconnectOverloaded(session: ClientSession, pendingBytes: number): void {
    const { ws } = session;
    overloadDisconnects++;
    logger.warn('client_overloaded', {
      clientId: session.id,
      bufferedBytes: ws.bufferedAmount,
      pendingBytes,
      limitBytes: config.maxBufferedBytes,
    });
    session.subscriptions.clear();
    ws.close(CLOSE_CODES.policyViolation, 'Client is not reading; too much unsent data');
    session.overloadTimer = setTimeout(() => {
      session.overloadTimer = null;
      ws.terminate();
    }, OVERLOAD_TERMINATE_MS);
  }

  return { start, stop, stats };
}

function requestPath(req: IncomingMessage): string {
  try {
    return new URL(req.url ?? '/', 'http://localhost').pathname;
  } catch {
    return '';
  }
}

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString('utf8');
  }
  return data.toString('utf8');
}
