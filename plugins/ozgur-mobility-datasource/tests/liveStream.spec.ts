import type { Locator } from '@playwright/test';

import { startRealServer } from '../src/test-utils/realServer';
import { CONTRACT_FIELDS, expect, readHealth, test, type WireMessage } from './fixtures';

type Observation = Record<(typeof CONTRACT_FIELDS)[number], string | number>;

function observationsIn(messages: WireMessage[]): Observation[] {
  return messages.flatMap((m) => (m.body.observations as Observation[] | undefined) ?? []);
}

async function choose(row: Locator, label: string, option: string): Promise<void> {
  await row.getByRole('combobox', { name: label }).click();
  await row.page().getByRole('option', { name: option, exact: true }).click();
}

test.use({ viewport: { width: 1600, height: 1000 } });

test.describe('live streaming in a real Grafana panel', () => {
  test('the default query streams live observations with all seven contract fields', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
    wire,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: await createMobilityDashboard('table') },
      id: '1',
    });
    const row = panelEditPage.getQueryEditorRow('A');

    await expect(row.getByTestId('mobility-connection-status')).toHaveText('Connected');
    await expect
      .poll(() => wire.sent('subscribe').at(-1)?.body)
      .toMatchObject({ mode: 'live', districts: 'all', intervalMs: 5000 });

    // Furkan's contract: exactly these seven fields, in this order.
    await expect(panelEditPage.panel.fieldNames).toHaveText(CONTRACT_FIELDS);
    await expect(panelEditPage.panel.locator).toContainText('Beşiktaş Çarşı Katlı Otoparkı');

    // Live updates keep arriving, one row per facility, with advancing tick timestamps.
    await expect.poll(() => wire.received('observations').length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    const ticks = wire.received('observations').map((m) => observationsIn([m]));
    for (const tick of ticks) {
      expect(tick).toHaveLength(8);
      expect(Object.keys(tick[0]!)).toEqual(CONTRACT_FIELDS);
    }
    const times = ticks.map((tick) => Number(tick[0]!.time));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
  });

  test('new observations appear in the panel while it is open', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: await createMobilityDashboard('table') },
      id: '1',
    });
    const row = panelEditPage.getQueryEditorRow('A');
    await choose(row, 'Interval', '1 s');

    // Sort by time, newest first, then watch the top row change.
    const timeHeader = panelEditPage.panel.fieldNames.filter({ hasText: /^time$/ });
    await timeHeader.click();
    await timeHeader.click();
    const newestTime = panelEditPage.panel.data.first();
    await expect(newestTime).toHaveText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
    const before = await newestTime.textContent();
    await expect(newestTime).not.toHaveText(before!, { timeout: 10_000 });
  });

  test('the district filter limits the stream and the panel to one district', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
    wire,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: await createMobilityDashboard('table') },
      id: '1',
    });
    const row = panelEditPage.getQueryEditorRow('A');
    await expect(row.getByTestId('mobility-connection-status')).toHaveText('Connected');
    const allDistricts = wire.sent('subscribe').at(-1)!.body.id;

    await choose(row, 'District', 'Kadıköy');

    await expect.poll(() => wire.sent('subscribe').at(-1)?.body).toMatchObject({ districts: ['Kadıköy'] });
    await expect.poll(() => wire.sent('unsubscribe').map((m) => m.body.id)).toContain(allDistricts);
    const kadikoy = wire.sent('subscribe').at(-1)!.body.id;
    await expect
      .poll(() => wire.messages.filter((m) => m.body.subscriptionId === kadikoy && m.body.observations).length)
      .toBeGreaterThanOrEqual(2);
    const received = observationsIn(wire.messages.filter((m) => m.body.subscriptionId === kadikoy));
    expect(new Set(received.map((o) => o.district))).toEqual(new Set(['Kadıköy']));

    const cells = panelEditPage.panel.data;
    await expect(cells.filter({ hasText: /^Kadıköy$/ }).first()).toBeVisible();
    await expect(cells.filter({ hasText: /^(Beşiktaş|Levent|Şişli)$/ })).toHaveCount(0);
  });

  test('a single numeric metric renders as a Time series graph', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
  }) => {
    // One numeric field, split into one series per facility with Grafana's own transformation.
    const uid = await createMobilityDashboard(
      'timeseries',
      { metric: 'occupancy_rate' },
      { transformations: [{ id: 'partitionByValues', options: { fields: ['lot_name'], keepFields: false } }] }
    );
    const panelEditPage = await gotoPanelEditPage({ dashboard: { uid }, id: '1' });
    const row = panelEditPage.getQueryEditorRow('A');
    await expect(row.getByText('Not compatible with the Smart Parking AI panel')).toBeVisible();

    const panel = panelEditPage.panel.locator;
    await expect(panel.locator('canvas').first()).toBeVisible();
    for (const lot of ['Beşiktaş Çarşı Katlı Otoparkı', 'Kadıköy Rıhtım İSPARK', 'Levent Metro & Plaza Garajı']) {
      await expect(panel).toContainText(`occupancy_rate ${lot}`);
    }
    await expect(panel).not.toContainText('No data');
    await expect(panel).not.toContainText('Data is missing a number field');
  });

  test('a lost server is reported, the last data stays visible and the stream recovers', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
    mobilityServer,
    wire,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: await createMobilityDashboard('table') },
      id: '1',
    });
    const row = panelEditPage.getQueryEditorRow('A');
    const badge = row.getByTestId('mobility-connection-status');
    await expect(badge).toHaveText('Connected');
    await expect(panelEditPage.panel.locator).toContainText('Levent Metro & Plaza Garajı');

    expect(await mobilityServer.stop()).toBe(0);
    const stoppedAt = Date.now();

    await expect(badge).toHaveText('Reconnecting');
    // Stale data is kept on screen instead of being replaced or invented.
    await expect(panelEditPage.panel.locator).toContainText('Levent Metro & Plaza Garajı');

    const restarted = await startRealServer(mobilityServer.port);
    try {
      await expect(badge).toHaveText('Connected', { timeout: 15_000 });
      await expect
        .poll(() => observationsIn(wire.received('observations')).filter((o) => Number(o.time) > stoppedAt).length, {
          timeout: 15_000,
        })
        .toBeGreaterThan(0);
      expect(wire.received('hello').length).toBeGreaterThanOrEqual(2);
      await expect.poll(() => readHealth(restarted)).toMatchObject({ clients: 1, liveSubscriptions: 1 });
      await expect(panelEditPage.panel.fieldNames).toHaveText(CONTRACT_FIELDS);
    } finally {
      await restarted.stop();
    }
  });

  test('ending a live query releases the server subscription and then the socket', async ({
    gotoPanelEditPage,
    createMobilityDashboard,
    mobilityServer,
    wire,
  }) => {
    const panelEditPage = await gotoPanelEditPage({
      dashboard: { uid: await createMobilityDashboard('table') },
      id: '1',
    });
    const row = panelEditPage.getQueryEditorRow('A');
    await expect(row.getByTestId('mobility-connection-status')).toHaveText('Connected');
    await expect.poll(() => readHealth(mobilityServer)).toMatchObject({ clients: 1, liveSubscriptions: 1 });
    const live = wire.sent('subscribe').at(-1)!.body.id;

    // Switching to Snapshot ends the live query; the snapshot is answered once and completes.
    await row.getByRole('radio', { name: 'Snapshot' }).check({ force: true });

    await expect.poll(() => wire.sent('unsubscribe').map((m) => m.body.id)).toContain(live);
    await expect.poll(() => wire.received('history').at(-1)?.body.mode).toBe('snapshot');
    await expect.poll(() => readHealth(mobilityServer)).toMatchObject({ liveSubscriptions: 0 });
    await expect(panelEditPage.panel.fieldNames).toHaveText(CONTRACT_FIELDS);
    // With nothing left to stream, the shared socket closes after its idle period (10 s).
    await expect
      .poll(() => readHealth(mobilityServer), { timeout: 20_000 })
      .toMatchObject({ clients: 0, liveSubscriptions: 0 });
  });
});
