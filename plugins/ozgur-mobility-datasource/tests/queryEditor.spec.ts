import { expect, test } from './fixtures';

test.use({ viewport: { width: 1600, height: 1000 } });

test('the query editor shows the AI-compatible defaults, the live status and the attribution', async ({
  gotoPanelEditPage,
  createMobilityDashboard,
}) => {
  const panelEditPage = await gotoPanelEditPage({
    dashboard: { uid: await createMobilityDashboard('table') },
    id: '1',
  });
  const row = panelEditPage.getQueryEditorRow('A');

  await expect(row.getByRole('combobox', { name: 'District' })).toHaveValue('All districts');
  await expect(row.getByRole('combobox', { name: 'Metric' })).toHaveValue('All metrics (AI panel compatible)');
  await expect(row.getByRole('radio', { name: 'Live' })).toBeChecked();
  await expect(row.getByRole('combobox', { name: 'Interval' })).toHaveValue('5 s');
  await expect(row.getByRole('spinbutton', { name: 'Max rows' })).toHaveValue('2000');
  await expect(row.getByTestId('mobility-connection-status')).toHaveText('Connected');
  await expect(row.getByText('Simulated data', { exact: true })).toBeVisible();
  await expect(row.getByTestId('mobility-attribution')).toContainText('Developed by Özgür Keş');
  // 2000 rows / 8 facilities = 250 updates every 5 s
  await expect(row.getByTestId('mobility-retention-hint')).toHaveText('· 2000 rows ≈ 21 min of live updates');
});

test('an invalid row limit is explained inline and is not sent to the server', async ({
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
  const subscribesBefore = wire.sent('subscribe').length;

  const maxRows = row.getByRole('spinbutton', { name: 'Max rows' });
  await maxRows.fill('50');
  await maxRows.press('Enter');

  await expect(row.getByText('Enter a whole number between 100 and 10000.')).toBeVisible();
  // Give a (wrong) re-run time to happen before asserting that none did.
  await panelEditPage.ctx.page.waitForTimeout(1500);
  expect(wire.sent('subscribe')).toHaveLength(subscribesBefore);

  await maxRows.fill('500');
  await maxRows.press('Enter');
  await expect(row.getByText('Enter a whole number between 100 and 10000.')).toBeHidden();
  await expect
    .poll(() => (wire.sent('subscribe').at(-1)?.body.history as { maxRows?: number } | undefined)?.maxRows)
    .toBe(500);
});

test('snapshot mode hides the interval and asks the server for history only', async ({
  gotoPanelEditPage,
  createMobilityDashboard,
  wire,
}) => {
  const panelEditPage = await gotoPanelEditPage({
    dashboard: { uid: await createMobilityDashboard('table') },
    id: '1',
  });
  const row = panelEditPage.getQueryEditorRow('A');
  await expect(row.getByRole('combobox', { name: 'Interval' })).toBeVisible();

  await row.getByRole('radio', { name: 'Snapshot' }).check({ force: true });

  await expect(row.getByRole('combobox', { name: 'Interval' })).toBeHidden();
  await expect.poll(() => wire.sent('subscribe').at(-1)?.body).toMatchObject({ mode: 'snapshot' });
  expect(wire.sent('subscribe').at(-1)?.body).not.toHaveProperty('intervalMs');
});
