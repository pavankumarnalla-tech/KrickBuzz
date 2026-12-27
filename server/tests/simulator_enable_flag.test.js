import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startConfiguredDemoSimulator } from '../src/engine/matchSimulator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');

function loadEnableFlagWithEnv(overrides) {
  const envCopy = { ...process.env, ...overrides };
  if (overrides.ENABLE_DEMO_SIMULATOR === undefined) {
    delete envCopy.ENABLE_DEMO_SIMULATOR;
  }

  const output = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { env } from './src/config/env.js'; console.log(JSON.stringify({ enableDemoSimulator: env.enableDemoSimulator }));",
    ],
    {
      cwd: serverDir,
      env: envCopy,
      encoding: 'utf8',
    }
  );
  return JSON.parse(output.trim());
}

test('ENABLE_DEMO_SIMULATOR defaults to false and ignores NODE_ENV', () => {
  const unsetProd = loadEnableFlagWithEnv({
    NODE_ENV: 'production',
    ENABLE_DEMO_SIMULATOR: undefined,
  });
  assert.equal(unsetProd.enableDemoSimulator, false);

  const falseProd = loadEnableFlagWithEnv({
    NODE_ENV: 'production',
    ENABLE_DEMO_SIMULATOR: 'false',
  });
  assert.equal(falseProd.enableDemoSimulator, false);

  const trueDev = loadEnableFlagWithEnv({
    NODE_ENV: 'development',
    ENABLE_DEMO_SIMULATOR: 'true',
  });
  assert.equal(trueDev.enableDemoSimulator, true);
});

test('startConfiguredDemoSimulator does not start simulator or claim epoch when disabled', async () => {
  let called = false;
  const result = await startConfiguredDemoSimulator({
    enabled: false,
    intervalMs: 3000,
    startFn: async () => {
      called = true;
      return { isRunning: true };
    },
  });

  assert.equal(result, null);
  assert.equal(called, false);
});

test('startConfiguredDemoSimulator starts simulator when enabled', async () => {
  let receivedOptions = null;
  const result = await startConfiguredDemoSimulator({
    enabled: true,
    intervalMs: 3000,
    startFn: async (opts) => {
      receivedOptions = opts;
      return { isRunning: true, ownedEpoch: 7 };
    },
  });

  assert.deepEqual(result, { isRunning: true, ownedEpoch: 7 });
  assert.equal(receivedOptions.intervalMs, 3000);
  assert.equal(receivedOptions.enabled, true);
});

test('server.js gates boot simulation through startConfiguredDemoSimulator', () => {
  const serverSrc = readFileSync(path.join(serverDir, 'src/server.js'), 'utf8');
  assert.match(serverSrc, /startConfiguredDemoSimulator\(\{\s*intervalMs:\s*3000\s*\}\)/);
  assert.equal(/startDemoSimulator\(/.test(serverSrc), false);
});
