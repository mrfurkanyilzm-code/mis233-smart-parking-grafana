/**
 * Shared Playwright fixtures for the end-to-end tests.
 *
 * Every test gets its own real ws-server (../../ws-server) on a free loopback port and, where needed,
 * its own data source created through the Grafana API and deleted afterwards. The browser's
 * WebSocket traffic is recorded so tests can assert on what actually crossed the wire.
 */
import { expect, test as base } from '@grafana/plugin-e2e';
import type { Page } from '@playwright/test';

import plugin from '../src/plugin.json';
import { freePort } from '../src/test-utils/fakeServer';
import { startRealServer, type RealServer } from '../src/test-utils/realServer';

export { expect };

export const PLUGIN_ID = plugin.id;

/** The seven contract fields, in contract order. */
export const CONTRACT_FIELDS = [
  'time',
  'district',
  'lot_name',
  'occupancy_rate',
  'traffic_density',
  'pm25',
  'cruising_minutes',
];

export interface WireMessage {
  direction: 'sent' | 'received';
  url: string;
  at: number;
  body: { type?: string; [key: string]: unknown };
}

/** Records every JSON frame of every WebSocket the page opens. */
export class WireRecorder {
  readonly messages: WireMessage[] = [];
  readonly openedUrls: string[] = [];

  constructor(page: Page) {
    page.on('websocket', (socket) => {
      this.openedUrls.push(socket.url());
      const record = (direction: WireMessage['direction']) => (frame: { payload: string | Buffer }) => {
        try {
          const body = JSON.parse(frame.payload.toString());
          this.messages.push({ direction, url: socket.url(), at: Date.now(), body });
        } catch {
          // Not JSON; the plugin never sends such frames.
        }
      };
      socket.on('framesent', record('sent'));
      socket.on('framereceived', record('received'));
    });
  }

  sent(type: string): WireMessage[] {
    return this.messages.filter((m) => m.direction === 'sent' && m.body.type === type);
  }

  received(type: string): WireMessage[] {
    return this.messages.filter((m) => m.direction === 'received' && m.body.type === type);
  }
}

export interface ServerHealth {
  clients: number;
  liveSubscriptions: number;
}

export async function readHealth(server: RealServer): Promise<ServerHealth> {
  const response = await fetch(server.healthUrl);
  return (await response.json()) as ServerHealth;
}

export type PanelType = 'table' | 'timeseries';

interface MobilityFixtures {
  /** A real ws-server on a free port, stopped after the test. */
  mobilityServer: RealServer;
  /** A data source of this plugin pointing at `mobilityServer`, deleted after the test. */
  mobilityDataSource: { uid: string; name: string };
  /**
   * Creates a dashboard with one panel (id 1) of the given type that queries `mobilityDataSource`
   * with the plugin's default query (`query` overrides individual fields). Deleted after the test.
   * Used instead of the visualization picker, which plugin-e2e 4.1.1 cannot drive in Grafana 13.3.
   */
  createMobilityDashboard: (
    panelType: PanelType,
    query?: Record<string, unknown>,
    panelExtras?: Record<string, unknown>
  ) => Promise<string>;
  wire: WireRecorder;
}

export const test = base.extend<MobilityFixtures>({
  mobilityServer: async ({}, use) => {
    const server = await startRealServer(await freePort());
    await use(server);
    await server.stop();
  },
  mobilityDataSource: async ({ createDataSource, grafanaAPIClient, mobilityServer }, use) => {
    const ds = await createDataSource({
      type: PLUGIN_ID,
      name: `mobility-e2e-${crypto.randomUUID()}`,
      jsonData: { wsUrl: mobilityServer.url, maxReconnectDelayMs: 2000 },
    });
    await use({ uid: ds.uid, name: ds.name });
    await grafanaAPIClient.deleteDataSourceByUID(ds.uid);
  },
  createMobilityDashboard: async ({ request, grafanaAPICredentials, mobilityDataSource }, use) => {
    const headers = {
      Authorization: `Basic ${Buffer.from(`${grafanaAPICredentials.user}:${grafanaAPICredentials.password}`).toString('base64')}`,
    };
    const created: string[] = [];
    await use(async (panelType, query = {}, panelExtras = {}) => {
      const datasource = { type: PLUGIN_ID, uid: mobilityDataSource.uid };
      const response = await request.post('/api/dashboards/db', {
        headers,
        data: {
          overwrite: false,
          dashboard: {
            title: `mobility-e2e-${crypto.randomUUID()}`,
            time: { from: 'now-15m', to: 'now' },
            panels: [
              {
                id: 1,
                type: panelType,
                title: `Urban mobility ${panelType}`,
                gridPos: { x: 0, y: 0, w: 24, h: 12 },
                datasource,
                targets: [{ refId: 'A', datasource, ...query }],
                ...panelExtras,
              },
            ],
          },
        },
      });
      expect(response.ok(), await response.text()).toBe(true);
      const { uid } = (await response.json()) as { uid: string };
      created.push(uid);
      return uid;
    });
    for (const uid of created) {
      await request.delete(`/api/dashboards/uid/${uid}`, { headers });
    }
  },
  wire: async ({ page }, use) => {
    await use(new WireRecorder(page));
  },
});
