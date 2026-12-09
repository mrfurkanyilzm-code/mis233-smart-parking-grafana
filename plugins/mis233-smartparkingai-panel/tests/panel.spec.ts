import { expect, test } from '@grafana/plugin-e2e';
import { resolve } from 'node:path';

test.use({
  provisioningRootDir: resolve(__dirname, '../../../provisioning'),
  viewport: { width: 1600, height: 1600 },
});

const dashboardFile = { fileName: 'smart-parking-dashboard.json' };

test('shows the team, provenance and both live panels on the provisioned dashboard', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard(dashboardFile);
  await gotoDashboardPage({ uid: dashboard.uid });

  await expect(page.getByText('Simulated data', { exact: true })).toBeVisible();
  await expect(page.getByText('Muhammet Furkan Yılmaz', { exact: true })).toBeVisible();
  await expect(page.getByText('Özgür Keş', { exact: true })).toBeVisible();
  await expect(page.getByText('Simulated Live Stream', { exact: true })).toHaveCount(2);
  await expect(page.getByText('8 Monitored Facilities')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Occupancy forecast chart' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
});

test('labels both panels as historical for a past range', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard(dashboardFile);
  await gotoDashboardPage({ uid: dashboard.uid, queryParams: new URLSearchParams({ from: 'now-2h', to: 'now-1h' }) });

  await expect(page.getByText(/Historical Snapshot \(as of/)).toHaveCount(2);
  await expect(page.getByText('Simulated Live Stream', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Occupancy forecast chart' })).toBeVisible();
});

test('shows an empty state for future ranges without generating panel demo data', async ({
  gotoDashboardPage,
  readProvisionedDashboard,
  page,
}) => {
  const dashboard = await readProvisionedDashboard(dashboardFile);
  const now = Date.now();
  const from = String(now + 3_600_000);
  const to = String(now + 7_200_000);
  await gotoDashboardPage({ uid: dashboard.uid, queryParams: new URLSearchParams({ from, to }) });

  await expect(page.getByText('No parking occupancy data')).toBeVisible();
  await expect(page.getByText('Waiting for parking data')).toBeVisible();
  await expect(page.getByText(/Historical Snapshot|Simulated Live Stream|Demo Data/)).toHaveCount(0);
});
