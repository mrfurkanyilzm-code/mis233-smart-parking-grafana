/**
 * @jest-environment node
 *
 * Cross-package contract consistency check (plugin side).
 *
 * The canonical contract lives in ws-server/src/contract/. This plugin keeps a copy in
 * src/contract/ because its build cannot import files outside src/. The tests below fail if the
 * copies drift apart — schema, districts, ranges, lots, fixtures or validation logic.
 * When the contract changes, update BOTH packages in the same commit.
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

const PLUGIN_CONTRACT_DIR = __dirname;
const SERVER_CONTRACT_DIR = resolve(__dirname, '../../../../ws-server/src/contract');

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Removes the only intended difference between the packages: `.ts` suffixes in relative imports. */
function normaliseImports(source: string): string {
  return source.replace(/from '(\.\.?\/[^']+)\.ts';/g, "from '$1';");
}

describe('cross-package contract consistency (Grafana plugin ⇄ ws-server)', () => {
  it('finds the canonical ws-server contract directory', () => {
    expect(existsSync(SERVER_CONTRACT_DIR)).toBe(true);
  });

  describe.each(['mobility-contract.json', 'contract-fixtures.json'])('%s', (file) => {
    it('is byte-identical in both packages', () => {
      expect(sha256(join(PLUGIN_CONTRACT_DIR, file))).toBe(sha256(join(SERVER_CONTRACT_DIR, file)));
    });

    it('has identical parsed content in both packages', () => {
      const plugin: unknown = JSON.parse(readFileSync(join(PLUGIN_CONTRACT_DIR, file), 'utf8'));
      const server: unknown = JSON.parse(readFileSync(join(SERVER_CONTRACT_DIR, file), 'utf8'));
      expect(plugin).toEqual(server);
    });
  });

  describe.each(['validate.ts', 'key.ts'])('%s', (file) => {
    it('has the same logic in both packages (only import specifiers may differ)', () => {
      const plugin = readFileSync(join(PLUGIN_CONTRACT_DIR, file), 'utf8');
      const server = readFileSync(join(SERVER_CONTRACT_DIR, file), 'utf8');
      expect(normaliseImports(plugin)).toBe(normaliseImports(server));
    });
  });
});
