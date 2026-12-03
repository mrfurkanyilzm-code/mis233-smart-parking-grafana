import { freePort } from '../src/test-utils/fakeServer';
import { expect, PLUGIN_ID, test } from './fixtures';

test('the plugin is installed in Grafana with its metadata', async ({ request }) => {
  const response = await request.get(`/api/plugins/${PLUGIN_ID}/settings`);
  await expect(response).toBeOK();
  const settings = await response.json();
  expect(settings).toMatchObject({
    id: PLUGIN_ID,
    type: 'datasource',
    name: 'Urban Mobility (WebSocket)',
    info: { author: { name: 'Özgür Keş' } },
  });
});

test('the config editor shows the attribution, the simulated-data notice and the default endpoint', async ({
  createDataSourceConfigPage,
  page,
}) => {
  await createDataSourceConfigPage({ type: PLUGIN_ID });

  await expect(page.getByTestId('mobility-attribution')).toContainText('Developed by Özgür Keş');
  await expect(page.getByText('Simulated data, no fallback')).toBeVisible();
  await expect(page.getByRole('textbox', { name: /WebSocket endpoint/ })).toHaveAttribute(
    'placeholder',
    'ws://127.0.0.1:8080/v1/stream'
  );
});

test('Save & test connects to the real server over WebSocket', async ({
  createDataSourceConfigPage,
  mobilityServer,
  page,
  selectors,
  wire,
}) => {
  const configPage = await createDataSourceConfigPage({ type: PLUGIN_ID });
  await page.getByRole('textbox', { name: /WebSocket endpoint/ }).fill(mobilityServer.url);
  await configPage.getByGrafanaSelector(selectors.pages.DataSource.saveAndTest).click();

  await expect(configPage).toHaveAlert('success', {
    hasText: /Connected to Urban Mobility server .*8 parking facilities in 4 districts; data provenance: simulated/,
  });
  // The success message is backed by a real handshake: hello received, ping answered by pong.
  expect(wire.openedUrls).toContain(mobilityServer.url);
  expect(wire.received('hello')[0]?.body).toMatchObject({ protocol: 'urban-mobility.v1', provenance: 'simulated' });
  expect(wire.sent('ping')).toHaveLength(1);
  expect(wire.received('pong')).toHaveLength(1);
});

test('Save & test reports an unreachable server as an error', async ({
  createDataSourceConfigPage,
  page,
  selectors,
}) => {
  const closedPort = await freePort();
  const configPage = await createDataSourceConfigPage({ type: PLUGIN_ID });
  await page.getByRole('textbox', { name: /WebSocket endpoint/ }).fill(`ws://127.0.0.1:${closedPort}/v1/stream`);
  await configPage.getByGrafanaSelector(selectors.pages.DataSource.saveAndTest).click();

  await expect(configPage).toHaveAlert('error', {
    hasText: `Cannot connect to ws://127.0.0.1:${closedPort}/v1/stream. Check that the WebSocket server is running`,
  });
});

test('an invalid endpoint is rejected inline before saving', async ({ createDataSourceConfigPage, page }) => {
  await createDataSourceConfigPage({ type: PLUGIN_ID });
  const endpoint = page.getByRole('textbox', { name: /WebSocket endpoint/ });
  await endpoint.fill('http://127.0.0.1:8080/v1/stream');
  await endpoint.blur();

  await expect(page.getByText(/ws:\/\/ or wss:\/\//)).toBeVisible();
});
