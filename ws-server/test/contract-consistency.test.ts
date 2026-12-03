/**
 * Cross-package contract consistency check.
 *
 * The canonical contract lives in ws-server/src/contract/. The Grafana plugin keeps a copy in
 * plugins/ozgur-mobility-datasource/src/contract/ (its build cannot import files outside src/).
 * This test fails if the copies drift apart in any way — schema, districts, ranges, lots or fixtures.
 * When the contract changes, update BOTH files in the same commit.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

const SERVER_CONTRACT_DIR = resolve(import.meta.dirname, '../src/contract');
const PLUGIN_CONTRACT_DIR = resolve(import.meta.dirname, '../../plugins/ozgur-mobility-datasource/src/contract');
const SHARED_FILES = ['mobility-contract.json', 'contract-fixtures.json'] as const;

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

describe('cross-package contract consistency (ws-server ⇄ Grafana plugin)', () => {
  for (const file of SHARED_FILES) {
    it(`${file} is byte-identical in both packages`, () => {
      const serverPath = join(SERVER_CONTRACT_DIR, file);
      const pluginPath = join(PLUGIN_CONTRACT_DIR, file);
      assert.ok(existsSync(pluginPath), `missing plugin copy: ${pluginPath}`);
      assert.equal(sha256(pluginPath), sha256(serverPath), `${file} differs between ws-server and plugin`);
    });

    it(`${file} has identical parsed content in both packages`, () => {
      const server: unknown = JSON.parse(readFileSync(join(SERVER_CONTRACT_DIR, file), 'utf8'));
      const plugin: unknown = JSON.parse(readFileSync(join(PLUGIN_CONTRACT_DIR, file), 'utf8'));
      assert.deepEqual(plugin, server);
    });
  }
});
