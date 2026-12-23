import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../install.sh', import.meta.url));
const ENTRY = 'plugins/featurelink-viewer/featurelink-webtak.plugin.js';

function webtak(manifest) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webtak-'));
  const file = path.join(dir, 'webtak-manifest.json');
  if (manifest !== undefined) { writeFileSync(file, manifest); chmodSync(file, 0o640); }
  const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { env: { ...process.env, WEBTAK_DIR: dir }, encoding: 'utf8' });
  return { dir, file, run, read: () => JSON.parse(readFileSync(file, 'utf8')) };
}

test('installs once, keeps everything else, and comes out clean', () => {
  const start = { iconsets: ['a'], plugins: ['plugins/other/other.js'] };
  const w = webtak(JSON.stringify(start));
  assert.equal(w.run().status, 0);
  assert.equal(w.run().status, 0);
  assert.deepEqual(w.read(), { iconsets: ['a'], plugins: ['plugins/other/other.js', ENTRY] });
  assert.equal(statSync(w.file).mode & 0o777, 0o640);
  assert.ok(existsSync(path.join(w.dir, ENTRY)));
  assert.equal(w.run('--remove').status, 0);
  assert.deepEqual(w.read(), start);
  assert.equal(existsSync(path.join(w.dir, ENTRY)), false);
});

test('leaves a broken or missing manifest alone', () => {
  const broken = webtak('{ not json');
  assert.notEqual(broken.run().status, 0);
  assert.equal(readFileSync(broken.file, 'utf8'), '{ not json');
  assert.notEqual(webtak().run().status, 0);
});
