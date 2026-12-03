/** Test-only builders for Grafana request and settings objects. */
import {
  CoreApp,
  dateTime,
  type DataQueryRequest,
  type DataQueryResponse,
  type DataSourceInstanceSettings,
} from '@grafana/data';
import type { Observable, Subscription } from 'rxjs';

import type { MobilityDataSourceOptions, MobilityQuery } from '../types';

export function instanceSettings(
  jsonData: MobilityDataSourceOptions = {}
): DataSourceInstanceSettings<MobilityDataSourceOptions> {
  return {
    id: 1,
    uid: 'mobility-test',
    type: 'ozgur-mobility-datasource',
    name: 'Urban Mobility (test)',
    access: 'proxy',
    readOnly: false,
    jsonData,
    meta: { id: 'ozgur-mobility-datasource' },
  } as unknown as DataSourceInstanceSettings<MobilityDataSourceOptions>;
}

export function queryRequest(
  targets: MobilityQuery[],
  range: { fromMs: number; toMs: number }
): DataQueryRequest<MobilityQuery> {
  const from = dateTime(range.fromMs);
  const to = dateTime(range.toMs);
  return {
    requestId: 'test',
    app: CoreApp.Dashboard,
    interval: '1s',
    intervalMs: 1000,
    range: { from, to, raw: { from, to } },
    scopedVars: {},
    targets,
    timezone: 'utc',
    startTime: Date.now(),
  } as DataQueryRequest<MobilityQuery>;
}

/** Collects every response, completion and error of an Observable. */
export class ResponseRecorder {
  readonly responses: DataQueryResponse[] = [];
  completed = false;
  error: unknown = undefined;
  readonly subscription: Subscription;

  constructor(source: Observable<DataQueryResponse>) {
    this.subscription = source.subscribe({
      next: (response) => this.responses.push(response),
      complete: () => (this.completed = true),
      error: (error: unknown) => (this.error = error),
    });
  }

  get last(): DataQueryResponse | undefined {
    return this.responses[this.responses.length - 1];
  }
}
