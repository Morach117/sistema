const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {
  createDatabaseBackup, hashFile, healthcheck, managedPath, normalizeManifest,
  preparationEnvironment, runUpdate,
} = require('../../services/update-runner');

const previousCommit = 'a'.repeat(40);
const targetCommit = 'b'.repeat(40);
const baseFiles = ['package.json', 'package-lock.json', 'server.js', 'ecosystem.config.js',
  'frontend/package.json', 'frontend/package-lock.json', 'database/migrations/001_history.js'];

async function write(root, relative, content) {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function fixture(t, changes = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sistema-update-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const appRoot = path.join(root, 'application');
  const workspaceRoot = path.join(root, 'updates');
  const jobPath = path.join(workspaceRoot, 'jobs', 'job-test-001', 'job.json');
  const stagePath = path.join(workspaceRoot, 'jobs', 'job-test-001', 'stage');
  for (const file of baseFiles) {
    const old = file.endsWith('package.json') ? JSON.stringify({ version: '1.0.0' }) : `old ${file}`;
    const next = file.endsWith('package.json') ? JSON.stringify({ version: '1.1.0' }) : `new ${file}`;
    await write(appRoot, file, old);
    await write(stagePath, file, file.startsWith('database/migrations/') ? old : next);
  }
  await write(appRoot, 'removed.js', 'removed old code');
  await write(stagePath, 'added.js', 'added new code');
  await write(appRoot, '.env', 'DB_PASSWORD=local-secret');
  await write(appRoot, 'config/.active_port', '3310');
  await write(appRoot, 'data/.jwt-secret', 'private-signing-key');
  await write(appRoot, 'data/uploads/receipt.xml', 'local receipt');
  await write(appRoot, 'csv/1.csv', 'local catalog');
  await write(appRoot, 'custom/local.js', 'local code');
  await write(appRoot, 'frontend/dist/index.html', '<html>old</html>');
  await write(appRoot, 'frontend/dist/assets/old-chunk.js', 'old lazy chunk');
  await write(appRoot, 'node_modules/pm2/bin/pm2', 'old pm2');
  await write(appRoot, 'node_modules/backend-version.txt', 'old dependency');
  await write(appRoot, 'frontend/node_modules/frontend-version.txt', 'old frontend dependency');
  const commands = [];
  const patches = [];
  let backupCount = 0;
  let probeCount = 0;
  let released = false;
  const storage = {
    readJson: async (file, fallback) => {
      try { return JSON.parse(await fs.readFile(file, 'utf8')); }
      catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
    },
    writeJsonAtomic: async (file, value) => write(path.dirname(file), path.basename(file), JSON.stringify(value)),
    updateJob: async (_file, patch) => { patches.push(patch); },
    releaseLock: async (_file, id) => { assert.equal(id, 'job-test-001'); released = true; },
  };
  const deps = {
    storage,
    npmCli: '/testing/npm-cli.js',
    prepareSource: async () => ({ stagePath, files: [...baseFiles, 'added.js'],
      previousFiles: [...baseFiles, 'removed.js'], previousCommit, healthPort: 3000,
      ...(changes.git ? { git: { executable: 'test-git' } } : {}) }),
    runCommand: async (executable, args, options) => {
      commands.push({ executable, args, cwd: options.cwd, env: options.env });
      if (changes.commandFailure?.(args)) throw new Error('injected command failure');
      if (args[0] === '/testing/npm-cli.js' && args.includes('ci')) {
        if (args.includes('frontend')) await write(stagePath, 'frontend/node_modules/frontend-version.txt', 'new frontend dependency');
        else {
          await write(stagePath, 'node_modules/backend-version.txt', 'new dependency');
          await write(stagePath, 'node_modules/pm2/bin/pm2', 'new pm2');
        }
      }
      if (args.includes('build')) {
        await write(stagePath, 'frontend/dist/index.html', '<html>new</html>');
        await write(stagePath, 'frontend/dist/assets/new-chunk.js', 'new lazy chunk');
      }
      if (args.includes('rev-parse')) return { output: changes.gitChanged ? targetCommit : previousCommit };
      if (args.includes('status')) return { output: changes.gitDirty ? ' M server.js' : '' };
      return { output: '' };
    },
    createDatabaseBackup: async ({ backupDir }) => {
      backupCount++;
      if (changes.backupFailure) throw new Error('injected backup failure');
      await write(backupDir, 'database.sql', 'verified complete database dump');
      const filePath = path.join(backupDir, 'database.sql');
      return { filePath, size: 31, sha256: await hashFile(filePath) };
    },
    healthcheck: async () => {
      probeCount++;
      if (probeCount <= (changes.failedProbes || 0)) throw new Error('injected health failure');
    },
  };
  const options = { appRoot, workspaceRoot, jobPath, targetCommit,
    updateId: 'job-test-001', source: { repository: 'Morach117/sistema', branch: 'main' },
    lockPath: path.join(workspaceRoot, 'lock.json'), healthPort: 3000 };
  return { root, options, deps, appRoot, stagePath, commands, patches,
    counters: () => ({ backupCount, probeCount, released }) };
}

test('a staged update preserves local files, verifies backup, retains lazy assets, and records the installed revision', async (t) => {
  const f = await fixture(t);
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'completed');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'new server.js');
  assert.equal(await fs.readFile(path.join(f.appRoot, '.env'), 'utf8'), 'DB_PASSWORD=local-secret');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'config/.active_port'), 'utf8'), '3310');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'data/.jwt-secret'), 'utf8'), 'private-signing-key');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'data/uploads/receipt.xml'), 'utf8'), 'local receipt');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'csv/1.csv'), 'utf8'), 'local catalog');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'custom/local.js'), 'utf8'), 'local code');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'node_modules/backend-version.txt'), 'utf8'), 'new dependency');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'frontend/node_modules/frontend-version.txt'), 'utf8'), 'new frontend dependency');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'frontend/dist/assets/old-chunk.js'), 'utf8'), 'old lazy chunk');
  await assert.rejects(fs.access(path.join(f.appRoot, 'removed.js')), { code: 'ENOENT' });
  const marker = JSON.parse(await fs.readFile(path.join(f.appRoot, 'data/updates/installed.json'), 'utf8'));
  assert.equal(marker.commit, targetCommit);
  assert.equal(marker.version, '1.1.0');
  assert.ok(marker.files.includes('added.js'));
  assert.equal(marker.hashes['server.js'], await hashFile(path.join(f.appRoot, 'server.js')));
  assert.deepEqual(Object.keys(marker.hashes).sort(), marker.files);
  assert.deepEqual(f.counters(), { backupCount: 1, probeCount: 1, released: true });
  const buildIndex = f.commands.findIndex(({ args }) => args.includes('build'));
  const stopIndex = f.commands.findIndex(({ args }) => args.includes('stop'));
  assert.ok(buildIndex >= 0 && stopIndex > buildIndex, 'build must finish before pausing the application');
  assert.ok(f.commands.some(({ args }) => args.includes('frontend') && args.includes('ci') && args.includes('--include=dev')),
    'Vite build tools must be installed even when the PM2 worker inherits NODE_ENV=production');
  assert.equal(f.patches.at(-1).state, 'completed');
});

test('failed startup rolls back code, dependency folders, Git metadata, and frontend while preserving database data', async (t) => {
  const f = await fixture(t, { git: true, failedProbes: 1 });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'rolled-back');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'old server.js');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'removed.js'), 'utf8'), 'removed old code');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'frontend/dist/index.html'), 'utf8'), '<html>old</html>');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'node_modules/backend-version.txt'), 'utf8'), 'old dependency');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'frontend/node_modules/frontend-version.txt'), 'utf8'), 'old frontend dependency');
  await assert.rejects(fs.access(path.join(f.appRoot, 'added.js')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(f.appRoot, 'data/updates/installed.json')), { code: 'ENOENT' });
  assert.deepEqual(f.commands.filter(({ args }) => args.includes('update-ref')).map(({ args }) => args.slice(-3)),
    [['HEAD', targetCommit, previousCommit], ['HEAD', previousCommit, targetCommit]]);
  assert.ok(!f.commands.some(({ args }) => args.includes('reset') || args.includes('clean')));
  assert.deepEqual(f.counters(), { backupCount: 1, probeCount: 2, released: true });
});

test('failed preparation leaves the running application untouched', async (t) => {
  const f = await fixture(t, { commandFailure: (args) => args.includes('ci') });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.ok(!f.commands.some(({ args }) => args.includes('stop')));
  assert.equal(f.counters().backupCount, 0);
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'old server.js');
});

test('Windows line endings keep the exact installed migration checksums during an otherwise valid update', async (t) => {
  const f = await fixture(t);
  const oldMigration = 'const id = "001_history";\r\nmodule.exports = { id };\r\n';
  const oldRunner = 'const runMigrations = () => {};\r\nmodule.exports = { runMigrations };\r\n';
  await write(f.appRoot, 'database/migrations/001_history.js', oldMigration);
  await write(f.stagePath, 'database/migrations/001_history.js', oldMigration.replace(/\r\n/g, '\n'));
  await write(f.appRoot, 'scripts/migrate.js', oldRunner);
  await write(f.stagePath, 'scripts/migrate.js', oldRunner.replace(/\r\n/g, '\n'));
  const prepare = f.deps.prepareSource;
  f.deps.prepareSource = async (...args) => {
    const prepared = await prepare(...args);
    return { ...prepared, files: [...prepared.files, 'scripts/migrate.js'],
      previousFiles: [...prepared.previousFiles, 'scripts/migrate.js'] };
  };
  const oldHash = await hashFile(path.join(f.appRoot, 'database/migrations/001_history.js'));
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'completed');
  assert.equal(await hashFile(path.join(f.appRoot, 'database/migrations/001_history.js')), oldHash);
  assert.equal(await fs.readFile(path.join(f.stagePath, 'database/migrations/001_history.js'), 'utf8'), oldMigration);
  assert.equal(await fs.readFile(path.join(f.appRoot, 'scripts/migrate.js'), 'utf8'), oldRunner);
  const marker = JSON.parse(await fs.readFile(path.join(f.appRoot, 'data/updates/installed.json'), 'utf8'));
  assert.equal(marker.hashes['database/migrations/001_history.js'], oldHash);
});

test('changing the migration runner is also refused before maintenance', async (t) => {
  const f = await fixture(t);
  await write(f.appRoot, 'scripts/migrate.js', 'old migration framework');
  await write(f.stagePath, 'scripts/migrate.js', 'new migration framework');
  const prepare = f.deps.prepareSource;
  f.deps.prepareSource = async (...args) => {
    const prepared = await prepare(...args);
    return { ...prepared, files: [...prepared.files, 'scripts/migrate.js'],
      previousFiles: [...prepared.previousFiles, 'scripts/migrate.js'] };
  };
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.match(result.message, /ensayo de migración/);
  assert.equal(f.commands.length, 0);
});

test('source progress objects produce readable string job messages', async (t) => {
  const f = await fixture(t);
  const prepare = f.deps.prepareSource;
  f.deps.prepareSource = async (options) => {
    await options.onProgress({ stage: 'downloading', message: 'Descargando paquete verificado.' });
    return prepare(options);
  };
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'completed');
  assert.ok(f.patches.some(({ message }) => message === 'Descargando paquete verificado.'));
  assert.ok(f.patches.every(({ message }) => typeof message === 'string'));
});

test('declared browser compatibility checks run after build and before stopping the app', async (t) => {
  const f = await fixture(t);
  await write(f.stagePath, 'frontend/package.json', JSON.stringify({
    version: '1.1.0', scripts: { 'check:compat': 'node scripts/check-edge109.mjs' },
  }));
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'completed');
  const build = f.commands.findIndex(({ args }) => args.includes('build'));
  const compatibility = f.commands.findIndex(({ args }) => args.includes('check:compat'));
  const stop = f.commands.findIndex(({ args }) => args.includes('stop'));
  assert.ok(build < compatibility && compatibility < stop);
  for (const command of f.commands.filter(({ cwd }) => cwd === f.stagePath)) {
    assert.ok(command.env && !Object.keys(command.env).some((key) => /^DB_/i.test(key) || /^(?:JWT_SECRET|MYSQL_PWD)$/i.test(key)));
  }
});

test('failed browser compatibility keeps the current service running', async (t) => {
  const f = await fixture(t, { commandFailure: (args) => args.includes('check:compat') });
  await write(f.stagePath, 'frontend/package.json', JSON.stringify({ scripts: { 'check:compat': 'node check.js' } }));
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.ok(!f.commands.some(({ args }) => args.includes('stop')));
  assert.equal(f.counters().backupCount, 0);
});

test('preparation environment removes database and signing credentials while keeping runtime settings', () => {
  assert.deepEqual(preparationEnvironment({ DB_HOST: 'production', DB_PASSWORD: 'secret',
    DB_NAME: 'branch', db_custom: 'secret', JWT_SECRET: 'secret', MYSQL_PWD: 'secret',
    PATH: 'runtime path', NODE_ENV: 'production', npm_config_registry: 'https://registry.npmjs.org' }),
  { PATH: 'runtime path', NODE_ENV: 'production', npm_config_registry: 'https://registry.npmjs.org' });
});

for (const change of ['content', 'added', 'removed']) {
  test(`changed migration ${change} is refused before stopping the service or touching production data`, async (t) => {
    const f = await fixture(t);
    if (change === 'content') await write(f.stagePath, 'database/migrations/001_history.js', 'changed migration');
    if (change === 'added') await write(f.stagePath, 'database/migrations/002_new.js', 'new migration');
    if (change === 'removed') {
      await fs.rm(path.join(f.stagePath, 'database/migrations/001_history.js'));
      const prepare = f.deps.prepareSource;
      f.deps.prepareSource = async (...args) => {
        const prepared = await prepare(...args);
        return { ...prepared, files: prepared.files.filter((file) => file !== 'database/migrations/001_history.js') };
      };
    }
    const result = await runUpdate(f.options, f.deps);
    assert.equal(result.state, 'failed');
    assert.match(result.message, /ensayo de migración/);
    assert.equal(f.commands.length, 0);
    assert.equal(f.counters().backupCount, 0);
  });
}

test('backup failure restarts the old version without applying any files', async (t) => {
  const f = await fixture(t, { backupFailure: true });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'old server.js');
  assert.equal(f.commands.filter(({ args }) => args.includes('restart')).length, 1);
  assert.equal(f.counters().probeCount, 1);
});

test('a conflicting unmanaged file is never overwritten', async (t) => {
  const f = await fixture(t);
  await write(f.appRoot, 'added.js', 'local customization');
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'added.js'), 'utf8'), 'local customization');
  assert.ok(!f.commands.some(({ args }) => args.includes('stop')));
});

test('Git changes during preparation prevent installation', async (t) => {
  const f = await fixture(t, { git: true, gitDirty: true });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.ok(!f.commands.some(({ args }) => args.includes('stop')));
});

test('a second failed health check records that recovery needs attention', async (t) => {
  const f = await fixture(t, { failedProbes: 2 });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.equal(result.recoveryRequired, true);
  assert.ok(result.backupPath);
  assert.equal(f.counters().released, true);
});

test('a partial dependency swap restores both old dependency folders before restarting', async (t) => {
  const f = await fixture(t);
  const execute = f.deps.runCommand;
  f.deps.runCommand = async (executable, args, options) => {
    const result = await execute(executable, args, options);
    if (args.includes('frontend') && args.includes('ci')) {
      await fs.rm(path.join(f.stagePath, 'frontend/node_modules'), { recursive: true });
    }
    return result;
  };
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'rolled-back');
  assert.deepEqual(f.patches.at(-1).rollback, { restored: true });
  assert.equal(await fs.readFile(path.join(f.appRoot, 'node_modules/backend-version.txt'), 'utf8'), 'old dependency');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'frontend/node_modules/frontend-version.txt'), 'utf8'), 'old frontend dependency');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'old server.js');
});

test('rollback refuses to overwrite files if the newly started service cannot be stopped', async (t) => {
  const f = await fixture(t, { failedProbes: 1 });
  const execute = f.deps.runCommand;
  let stops = 0;
  f.deps.runCommand = async (executable, args, options) => {
    if (args.includes('stop') && ++stops === 2) throw new Error('injected refusal to stop new process');
    return execute(executable, args, options);
  };
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.equal(result.recoveryRequired, true);
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'new server.js');
  assert.ok(result.backupPath);
});

test('a post-install Git index failure restores the previous commit and index without resetting local data', async (t) => {
  const f = await fixture(t, { git: true,
    commandFailure: (args) => args.includes('read-tree') && args.includes(targetCommit) });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'rolled-back');
  assert.equal(await fs.readFile(path.join(f.appRoot, 'server.js'), 'utf8'), 'old server.js');
  assert.deepEqual(f.commands.filter(({ args }) => args.includes('update-ref')).map(({ args }) => args.slice(-3)),
    [['HEAD', targetCommit, previousCommit], ['HEAD', previousCommit, targetCommit]]);
  assert.equal(f.counters().probeCount, 1);
});

test('managed paths reject traversal, links targets, local credentials and runtime data', () => {
  for (const file of ['../server.js', 'C:/server.js', 'a\\b.js', '.env', '.env.local', 'data/a.json',
    'uploads/a.xml', 'backups/a.sql', 'csv/1.csv', 'config/.active_port', 'FRONTEND/node_modules/a.js',
    'node_modules/a.js', '.git/HEAD', 'a/../b.js', '/absolute.js']) {
    assert.throws(() => managedPath(file), file);
  }
  assert.throws(() => normalizeManifest(['server.js', 'SERVER.js']), /duplicados/);
  assert.equal(managedPath('services/update-runner.js'), 'services/update-runner.js');
});

test('a symbolic link inside the stage cannot redirect a managed file outside the workspace', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(path.join(f.root, 'external'), { recursive: true });
  await write(path.join(f.root, 'external'), 'redirected.js', 'outside');
  try { await fs.symlink(path.join(f.root, 'external'), path.join(f.stagePath, 'linked'), 'junction'); }
  catch (error) { if (error.code === 'EPERM') { t.skip('junction unavailable'); return; } throw error; }
  const prepare = f.deps.prepareSource;
  f.deps.prepareSource = async (...args) => ({ ...await prepare(...args), files: [...baseFiles, 'linked/redirected.js'] });
  const result = await runUpdate(f.options, f.deps);
  assert.equal(result.state, 'failed');
  assert.equal(f.commands.length, 0);
  assert.equal(await fs.readFile(path.join(f.root, 'external/redirected.js'), 'utf8'), 'outside');
});

test('backup verification checks the external file hash rather than trusting subprocess output', async (t) => {
  const f = await fixture(t);
  const backupDir = path.join(f.options.workspaceRoot, 'backup-check');
  await write(backupDir, 'good.sql', 'verified sql');
  const filePath = path.join(backupDir, 'good.sql');
  const sha256 = await hashFile(filePath);
  const invoke = async (returnedHash) => createDatabaseBackup({
    appRoot: f.appRoot, backupDir, workerPath: '/testing/update-worker.js',
    execute: async () => ({ output: JSON.stringify({ filePath, sha256: returnedHash }) }),
  });
  assert.equal((await invoke(sha256)).sha256, sha256);
  await assert.rejects(invoke('0'.repeat(64)), /hash/);
});

test('readiness requires both a usable database and the served application document', async () => {
  let requests = 0;
  await healthcheck({ port: 3000, timeoutMs: 1000, delayImpl: async () => {}, fetchImpl: async (url) => {
    requests++;
    return url.endsWith('/health')
      ? { ok: true, json: async () => ({ status: 'ready' }) }
      : { ok: true, text: async () => '<!doctype html><html lang="es">app</html>' };
  } });
  assert.equal(requests, 2);
});
