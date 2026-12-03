/**
 * Accessibility (WCAG 2.0/2.1 A and AA, including colour contrast) of the plugin's own UI, in both
 * Grafana themes. The scan is limited to the editors this plugin renders; Grafana's own chrome is
 * out of scope. The theme is chosen with Grafana's `theme` URL parameter, so user preferences stay
 * unchanged. (A CSS selector is used for `include`: a Playwright Locator cannot be serialised by
 * @axe-core/playwright 4.14.1 here.)
 */
import { expect, PLUGIN_ID, test } from './fixtures';

const THEMES = ['dark', 'light'] as const;

test.use({ viewport: { width: 1440, height: 1000 } });

for (const theme of THEMES) {
  test(`the config editor has no accessibility violations in the ${theme} theme`, async ({
    createDataSourceConfigPage,
    page,
    scanForA11yViolations,
  }) => {
    const configPage = await createDataSourceConfigPage({ type: PLUGIN_ID });
    await page.goto(`/connections/datasources/edit/${configPage.datasource.uid}?theme=${theme}`);
    const editor = page.getByTestId('mobility-config-editor');
    await expect(editor).toBeVisible();
    // An error state, so validation messages are scanned too.
    await page.getByRole('textbox', { name: /WebSocket endpoint/ }).fill('http://example.org');

    const report = await scanForA11yViolations({ include: '[data-testid="mobility-config-editor"]' });
    expect(report).toHaveNoA11yViolations();
  });

  test(`the query editor has no accessibility violations in the ${theme} theme`, async ({
    gotoPanelEditPage,
    createMobilityDashboard,
    page,
    scanForA11yViolations,
  }) => {
    const uid = await createMobilityDashboard('table', { metric: 'pm25' });
    await gotoPanelEditPage({ dashboard: { uid }, id: '1' });
    await page.goto(`/d/${uid}?orgId=1&editPanel=1&theme=${theme}`);
    const editor = page.getByTestId('mobility-query-editor');
    await expect(editor.getByTestId('mobility-connection-status')).toHaveText('Connected');

    const report = await scanForA11yViolations({ include: '[data-testid="mobility-query-editor"]' });
    expect(report).toHaveNoA11yViolations();
  });
}
