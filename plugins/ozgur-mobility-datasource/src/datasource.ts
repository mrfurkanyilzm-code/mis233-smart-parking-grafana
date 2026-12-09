import {
  CoreApp,
  createDataFrame,
  DataQueryRequest,
  DataQueryResponse,
  DataSourceApi,
  DataSourceInstanceSettings,
  LoadingState,
  type TestDataSourceResponse,
} from '@grafana/data';
import { defer, merge, Observable, of } from 'rxjs';

import { resolveQuery } from './query/normalize';
import { runMobilityQuery, SIMULATED_DATA_NOTICE } from './query/runQuery';
import { resolveConnectionSettings, type ConnectionSettings } from './query/settings';
import { resolveTimeWindow } from './query/timeWindow';
import { MobilityConnection, type ConnectionOptions, type SocketLike } from './transport/MobilityConnection';
import { probeServer } from './transport/probe';
import { DEFAULT_QUERY, type MobilityDataSourceOptions, type MobilityQuery } from './types';

/** Test seams; Grafana itself only passes instance settings. */
export interface DataSourceDependencies {
  createSocket?: (url: string) => SocketLike;
  now?: () => number;
  /** Connection timing overrides (tests only). */
  timing?: Pick<
    ConnectionOptions,
    'idleCloseMs' | 'livenessIntervalMs' | 'pongTimeoutMs' | 'ackTimeoutMs' | 'maxSubscribeAttempts' | 'sendBudget'
  >;
}

const GRAFANA_DEPENDENCIES: DataSourceDependencies = {};

/**
 * Connections shared by every DataSource instance of the same data source.
 *
 * Grafana may create more than one instance for one data source: in Grafana 13.3 the panel editor's
 * query editor and the panel's query runner receive different instances. A connection per instance
 * would open extra sockets and show the editor a status that never changes. Connections are keyed by
 * the dependency set (so tests stay isolated), the data source uid and its connection settings.
 */
const sharedConnections = new WeakMap<
  DataSourceDependencies,
  Map<string, { settingsKey: string; connection: MobilityConnection }>
>();

function sharedConnection(
  dependencies: DataSourceDependencies,
  uid: string,
  settings: ConnectionSettings
): MobilityConnection {
  let byUid = sharedConnections.get(dependencies);
  if (byUid === undefined) {
    byUid = new Map();
    sharedConnections.set(dependencies, byUid);
  }
  const settingsKey = JSON.stringify(settings);
  const existing = byUid.get(uid);
  if (existing !== undefined && existing.settingsKey === settingsKey && !existing.connection.isDisposed) {
    return existing.connection;
  }
  // Settings changed (or the old connection was disposed). An unused old connection is released now;
  // one still serving a query keeps running for it and closes itself once that query ends.
  if (existing !== undefined && existing.connection.activeStreams === 0) {
    existing.connection.dispose();
  }
  const connection = new MobilityConnection({
    ...settings,
    ...(dependencies.createSocket ? { createSocket: dependencies.createSocket } : {}),
    ...(dependencies.now ? { now: dependencies.now } : {}),
    ...dependencies.timing,
  });
  byUid.set(uid, { settingsKey, connection });
  return connection;
}

/**
 * Urban Mobility data source: streams simulated observations from the ws-server over one WebSocket
 * shared by all queries of the data source. Developed by Özgür Keş.
 */
export class DataSource extends DataSourceApi<MobilityQuery, MobilityDataSourceOptions> {
  private readonly settings: ConnectionSettings | null;
  private readonly settingsError: string | null;
  private readonly dependencies: DataSourceDependencies;
  private connection: MobilityConnection | null = null;

  constructor(
    instanceSettings: DataSourceInstanceSettings<MobilityDataSourceOptions>,
    dependencies: DataSourceDependencies = GRAFANA_DEPENDENCIES
  ) {
    super(instanceSettings);
    this.dependencies = dependencies;
    const resolved = resolveConnectionSettings(instanceSettings.jsonData);
    this.settings = resolved.ok ? resolved.settings : null;
    this.settingsError = resolved.ok ? null : resolved.message;
  }

  getDefaultQuery(_: CoreApp): Partial<MobilityQuery> {
    return { ...DEFAULT_QUERY };
  }

  filterQuery(query: MobilityQuery): boolean {
    return query.hide !== true;
  }

  /** The connection shared by all instances of this data source. Exposed for the query editor status badge. */
  getConnection(): MobilityConnection | null {
    if (this.settings === null) {
      return null;
    }
    if (this.connection === null || this.connection.isDisposed) {
      this.connection = sharedConnection(this.dependencies, this.uid, this.settings);
    }
    return this.connection;
  }

  query(request: DataQueryRequest<MobilityQuery>): Observable<DataQueryResponse> {
    const targets = request.targets.filter((target) => target.hide !== true);
    if (targets.length === 0) {
      return of({ data: [], state: LoadingState.Done });
    }
    return merge(...targets.map((target) => defer(() => this.runTarget(target, request))));
  }

  private runTarget(target: MobilityQuery, request: DataQueryRequest<MobilityQuery>): Observable<DataQueryResponse> {
    const connection = this.getConnection();
    if (connection === null) {
      return errorResponse(target.refId, `Invalid data source settings: ${this.settingsError}`);
    }
    const resolved = resolveQuery(target);
    if (!resolved.ok) {
      return errorResponse(target.refId, `Invalid query: ${resolved.message}`);
    }
    const now = this.dependencies.now ?? (() => Date.now());
    const plan = resolveTimeWindow(
      request.range.from.valueOf(),
      request.range.to.valueOf(),
      now(),
      resolved.query.mode
    );
    if (plan.kind === 'empty') {
      const text =
        plan.reason === 'range-in-future'
          ? 'The selected time range starts in the future; there is no data to show.'
          : 'The selected time range is invalid.';
      return of({
        key: target.refId,
        state: LoadingState.Done,
        data: [
          createDataFrame({
            refId: target.refId,
            fields: [],
            meta: {
              notices: [
                { severity: 'info', text },
                { severity: 'info', text: SIMULATED_DATA_NOTICE },
              ],
            },
          }),
        ],
      });
    }
    return runMobilityQuery({ connection, query: resolved.query, plan, timeZone: request.timezone, now });
  }

  /** "Save & test": opens a real WebSocket, checks the hello and protocol, and measures one round trip. */
  async testDatasource(): Promise<TestDataSourceResponse> {
    if (this.settings === null) {
      return { status: 'error', message: `Invalid settings: ${this.settingsError}` };
    }
    const result = await probeServer({
      url: this.settings.wsUrl,
      timeoutMs: this.settings.connectTimeoutMs,
      createSocket: this.dependencies.createSocket,
      now: this.dependencies.now,
    });
    if (!result.ok) {
      return { status: 'error', message: result.message };
    }
    const { hello, roundTripMs } = result;
    return {
      status: 'success',
      message:
        `Connected to Urban Mobility server ${hello.serverVersion} (${hello.protocol}, contract ${hello.contractVersion}). ` +
        `${hello.lots.length} parking facilities in ${hello.districts.length} districts; ` +
        `data provenance: ${hello.provenance}. Round trip: ${roundTripMs} ms.`,
    };
  }
}

function errorResponse(refId: string, message: string): Observable<DataQueryResponse> {
  const error = { refId, message };
  return of({ key: refId, data: [], state: LoadingState.Error, errors: [error] });
}
