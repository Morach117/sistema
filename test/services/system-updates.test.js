const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { deflateRawSync } = require('node:zlib');
const { execFileSync, spawnSync } = require('node:child_process');

const { extractArchive, validateManifest, inspectInstallation } = require('../../services/system-update-source');
const { readJson, writeJsonAtomic, updateJob, releaseLock } = require('../../services/system-update-storage');
const { createSystemUpdateService, nodeBuildSupported } = require('../../services/system-update-service');

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Construct real ZIP records so extraction tests exercise the parser rather than mock it.
function archive(entries) {
  const localRecords = [];
  const centralRecords = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const body = Buffer.from(entry.body || 'fixture', 'utf8');
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(body) : body;
    const checksum = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.declaredSize ?? body.length, 22);
    local.writeUInt16LE(name.length, 26);
    localRecords.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.declaredSize ?? body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralRecords.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localRecords, centralDirectory, end]);
}

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'system-update-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('update journal publishes valid JSON atomically without leaving intermediate files', async (t) => {
  const directory = await temporaryDirectory(t);
  const file = path.join(directory, 'job.json');
  await writeJsonAtomic(file, { stage: 'preparing', sequence: 1 });
  await writeJsonAtomic(file, { stage: 'ready', sequence: 2 });
  assert.deepEqual(await readJson(file), { stage: 'ready', sequence: 2 });
  assert.deepEqual(await fs.readdir(directory), ['job.json']);
});

test('update lock can only be released by its recorded owner', async (t) => {
  const directory = await temporaryDirectory(t);
  const lock = path.join(directory, 'lock.json');
  await writeJsonAtomic(lock, { id: 'first-update' });
  assert.equal(releaseLock(lock, 'different-update'), false);
  assert.deepEqual(await readJson(lock), { id: 'first-update' });
  assert.equal(releaseLock(lock, 'first-update'), true);
  assert.equal(await readJson(lock), null);
});

test('update job patches preserve prior recovery information and record their timestamp', async (t) => {
  const directory = await temporaryDirectory(t);
  const file = path.join(directory, 'job.json');
  await writeJsonAtomic(file, { id: 'update-fixture', previousCommit: 'a'.repeat(40), stage: 'queued' });
  const result = await updateJob(file, { stage: 'preparing', progress: 25 });
  assert.equal(result.previousCommit, 'a'.repeat(40));
  assert.equal(result.stage, 'preparing');
  assert.equal(result.progress, 25);
  assert.equal(Number.isFinite(Date.parse(result.updatedAt)), true);
});

test('offline installations identify their release without requiring Git', async (t) => {
  const directory = await temporaryDirectory(t);
  await writeJsonAtomic(path.join(directory, 'package.json'), { version: '1.2.3' });
  await writeJsonAtomic(path.join(directory, 'update-manifest.json'), {
    commit: 'a'.repeat(40), files: ['server.js', 'package.json'],
  });
  const installation = await inspectInstallation(directory);
  assert.deepEqual(installation, {
    commit: 'a'.repeat(40), branch: 'main', files: ['package.json', 'server.js'], dirty: false, verified: false, git: false, version: '1.2.3',
  });
  await writeJsonAtomic(path.join(directory, 'data', 'updates', 'installed.json'), {
    commit: 'b'.repeat(40), files: ['app.js', 'package.json', 'server.js'],
  });
  assert.equal((await inspectInstallation(directory)).commit, 'b'.repeat(40));
});

test('an invalid offline manifest cannot overwrite protected local data', async (t) => {
  const directory = await temporaryDirectory(t);
  await writeJsonAtomic(path.join(directory, 'package.json'), { version: '1.0.0' });
  await writeJsonAtomic(path.join(directory, 'update-manifest.json'), {
    commit: 'a'.repeat(40), files: ['server.js', '.env'],
  });
  await assert.rejects(() => inspectInstallation(directory), /datos locales/);
});

test('Git installations preserve untracked operator files but detect edited tracked code', {
  skip: Boolean(spawnSync('git', ['--version'], { windowsHide: true, stdio: 'ignore' }).error),
}, async (t) => {
  const directory = await temporaryDirectory(t);
  await writeJsonAtomic(path.join(directory, 'package.json'), { version: '1.0.0' });
  await fs.writeFile(path.join(directory, 'server.js'), 'module.exports = {};\n');
  const git = (args) => execFileSync('git', ['-C', directory, ...args], { windowsHide: true, stdio: 'pipe' });
  git(['init', '-q']);
  git(['add', 'package.json', 'server.js']);
  git(['-c', 'user.name=Update fixture', '-c', 'user.email=update-test@example.invalid', 'commit', '-qm', 'fixture']);
  await fs.mkdir(path.join(directory, 'graphify-out'));
  await fs.writeFile(path.join(directory, 'graphify-out', 'local-notes.txt'), 'Preserve operator files.');
  await fs.writeFile(path.join(directory, '.env'), 'LOCAL_FIXTURE=preserve');
  const installation = await inspectInstallation(directory);
  assert.equal(installation.git, true);
  assert.equal(installation.dirty, false);
  assert.match(installation.commit, /^[a-f0-9]{40}$/);
  assert.deepEqual(installation.files, ['package.json', 'server.js']);
  await fs.writeFile(path.join(directory, 'server.js'), 'module.exports = { changed: true };\n');
  assert.equal((await inspectInstallation(directory)).dirty, true);
  assert.equal(await fs.readFile(path.join(directory, '.env'), 'utf8'), 'LOCAL_FIXTURE=preserve');
});

test('update archive extracts ordinary stored and deflated files inside its isolated stage', async (t) => {
  const directory = await temporaryDirectory(t);
  const stage = path.join(directory, 'stage');
  const result = await extractArchive(archive([
    { name: 'sistema-test/server.js', body: 'module.exports = {};', method: 0 },
    { name: 'sistema-test/frontend/src/main.jsx', body: 'export default "fixture";' },
  ]), stage);
  assert.deepEqual(result, ['frontend/src/main.jsx', 'server.js']);
  assert.equal(await fs.readFile(path.join(stage, 'server.js'), 'utf8'), 'module.exports = {};');
  assert.equal(await fs.readFile(path.join(stage, 'frontend', 'src', 'main.jsx'), 'utf8'), 'export default "fixture";');
});

test('update archive filters local database credentials, uploaded files and runtime state', async (t) => {
  const directory = await temporaryDirectory(t);
  const stage = path.join(directory, 'stage');
  const result = await extractArchive(archive([
    { name: 'sistema-test/server.js' },
    { name: 'sistema-test/.env', body: 'SECRET=forbidden' },
    { name: 'sistema-test/data/.jwt-secret', body: 'secret' },
    { name: 'sistema-test/uploads/factura.xml' },
    { name: 'sistema-test/node_modules/package/index.js' },
    { name: 'sistema-test/config/.active_port' },
  ]), stage);
  assert.deepEqual(result, ['server.js']);
  for (const relative of ['.env', 'data', 'uploads', 'node_modules', 'config/.active_port']) {
    await assert.rejects(fs.stat(path.join(stage, relative)), { code: 'ENOENT' });
  }
});

test('update manifests are deterministic and reject local or unsafe paths', () => {
  assert.deepEqual(validateManifest(['server.js', 'frontend/src/main.jsx']), ['frontend/src/main.jsx', 'server.js']);
  for (const relative of ['.env', 'data/job.json', 'uploads/factura.xml', 'backups/copy.sql', '.git/config', '../outside.txt', 'config/.active_port']) {
    assert.throws(() => validateManifest([relative]), `Expected rejection of ${relative}`);
  }
});

for (const name of [
  'sistema-test/../../outside.txt',
  'sistema-test/../outside.txt',
  '/sistema-test/outside.txt',
  'C:/outside.txt',
  'sistema-test/dir\\outside.txt',
  'sistema-test/server.js:payload',
  'sistema-test/CON.txt',
  'sistema-test/file. ',
]) {
  test(`update archive rejects an unsafe ZIP entry: ${name}`, async (t) => {
    const directory = await temporaryDirectory(t);
    await assert.rejects(async () => extractArchive(archive([{ name }]), path.join(directory, 'stage')));
    await assert.rejects(fs.stat(path.join(directory, 'outside.txt')), { code: 'ENOENT' });
  });
}

test('update archive rejects symbolic links instead of following them', async (t) => {
  const directory = await temporaryDirectory(t);
  await assert.rejects(async () => extractArchive(archive([
    { name: 'sistema-test/server.js', body: '../../outside', mode: 0o120777 },
  ]), path.join(directory, 'stage')));
});

test('update archive rejects duplicate file names that collide on Windows', async (t) => {
  const directory = await temporaryDirectory(t);
  await assert.rejects(async () => extractArchive(archive([
    { name: 'sistema-test/server.js', body: 'first' },
    { name: 'sistema-test/SERVER.js', body: 'second' },
  ]), path.join(directory, 'stage')));
});

test('update archive rejects a ZIP bomb using declared expansion size before extracting', async (t) => {
  const directory = await temporaryDirectory(t);
  await assert.rejects(async () => extractArchive(archive([
    { name: 'sistema-test/server.js', declaredSize: 0x7fffffff },
  ]), path.join(directory, 'stage')));
});

test('update archive enforces entry count and per-file limits', async (t) => {
  const directory = await temporaryDirectory(t);
  await assert.rejects(async () => extractArchive(archive([
    { name: 'sistema-test/server.js', body: 'abcdef' },
  ]), path.join(directory, 'file-stage'), { limits: { maxEntryBytes: 5 } }));
  await assert.rejects(async () => extractArchive(archive([
    { name: 'sistema-test/server.js' },
    { name: 'sistema-test/app.js' },
  ]), path.join(directory, 'count-stage'), { limits: { maxEntries: 1 } }));
});

test('update archive rejects truncated archives', async (t) => {
  const directory = await temporaryDirectory(t);
  const buffer = archive([{ name: 'sistema-test/server.js' }]);
  await assert.rejects(async () => extractArchive(buffer.subarray(0, buffer.length - 5), path.join(directory, 'stage')));
});

test('update archive verifies CRC before publishing a corrupted file', async (t) => {
  const directory = await temporaryDirectory(t);
  const name = 'sistema-test/server.js';
  const buffer = archive([{ name, body: 'fixture', method: 0 }]);
  buffer[30 + Buffer.byteLength(name)] ^= 1;
  await assert.rejects(async () => extractArchive(buffer, path.join(directory, 'stage')), /integridad/);
  await assert.rejects(fs.stat(path.join(directory, 'stage', 'server.js')), { code: 'ENOENT' });
});

test('update archive requires the expected commit prefix and bounds total expanded bytes', async (t) => {
  const directory = await temporaryDirectory(t);
  const buffer = archive([
    { name: 'sistema-test/server.js', body: 'abcdef' },
    { name: 'sistema-test/app.js', body: 'abcdef' },
  ]);
  await assert.rejects(async () => extractArchive(buffer, path.join(directory, 'prefix-stage'), { expectedPrefix: 'another-version' }));
  await assert.rejects(async () => extractArchive(buffer, path.join(directory, 'size-stage'), { limits: { maxTotalBytes: 10 } }));
});

const installedCommit = 'a'.repeat(40);
const updateCommit = 'b'.repeat(40);

async function serviceFixture(t, overrides = {}) {
  const directory = await temporaryDirectory(t);
  const appRoot = path.join(directory, 'installation');
  await fs.mkdir(appRoot);
  await writeJsonAtomic(path.join(appRoot, 'package.json'), { version: '1.0.0' });
  const state = {
    now: Date.UTC(2026, 9, 3, 18),
    remote: { commit: updateCommit, subject: 'Una mejora publicada', date: '2026-10-03T12:00:00Z' },
    installation: { commit: installedCommit, branch: 'main', files: ['package.json', 'server.js'], dirty: false, git: false, version: '1.0.0' },
    remoteCalls: 0, prepared: [], launched: [],
  };
  const createService = () => createSystemUpdateService({
    appRoot,
    apiPort: 3000,
    autoUpdateOnStartup: true,
    clock: () => state.now,
    inspect: async () => state.installation,
    remoteCheck: async () => { state.remoteCalls += 1; return state.remote; },
    runtime: async () => ({ canInstall: true, reason: null, pm2Name: 'papeleria-sistema', pm2Id: 0 }),
    prepareWorker: async (options) => { state.prepared.push(options); return { workerRoot: directory, scriptPath: path.join(directory, 'fake-worker.js') }; },
    launchWorker: async (options) => { state.launched.push(options); return { name: 'fixture-worker', pid: 123 }; },
    ...overrides,
  });
  return { service: createService(), createService, state, appRoot, store: path.join(appRoot, 'data', 'updates') };
}

test('reading update status never contacts GitHub or starts an update', async (t) => {
  const { service, state } = await serviceFixture(t);
  const status = await service.status();
  assert.equal(status.installed.commit, installedCommit);
  assert.deepEqual(status.source, { repository: 'Morach117/sistema', branch: 'main' });
  assert.equal(status.available, null);
  assert.equal(status.capabilities.canInstall, true);
  assert.equal(state.remoteCalls, 0);
  assert.deepEqual(state.launched, []);
});

test('explicit update checks cache the checked release to avoid repeated GitHub requests', async (t) => {
  const { service, state } = await serviceFixture(t);
  const first = await service.check();
  assert.equal(first.available.commit, updateCommit);
  assert.equal(first.check.error, null);
  await service.check();
  assert.equal(state.remoteCalls, 1);
  state.now += 31_000;
  await service.check();
  assert.equal(state.remoteCalls, 2);
});

test('malformed and unchecked update commits never prepare a worker', async (t) => {
  const { service, state } = await serviceFixture(t);
  for (const targetCommit of ['', 'main', 'b'.repeat(7), '../outside', 'g'.repeat(40), null]) {
    await assert.rejects(() => service.install({ targetCommit }), (error) => error.status === 400 && error.isPublic === true);
  }
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  assert.equal(state.remoteCalls, 0);
  assert.deepEqual(state.prepared, []);
  assert.deepEqual(state.launched, []);
});

test('install rejects a release that moved after the administrator checked it and releases its lock', async (t) => {
  const { service, state, store } = await serviceFixture(t);
  await service.check();
  state.remote = { ...state.remote, commit: 'c'.repeat(40) };
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409 && /otra versión/.test(error.message));
  await assert.rejects(fs.stat(path.join(store, 'install.lock')), { code: 'ENOENT' });
  assert.deepEqual(state.prepared, []);
  assert.deepEqual(state.launched, []);
  assert.equal((await service.status()).available.commit, 'c'.repeat(40));
});

test('a stale update check requires a fresh administrator check before installation', async (t) => {
  const { service, state } = await serviceFixture(t);
  await service.check();
  state.now += 60 * 60_000 + 1;
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  assert.equal(state.remoteCalls, 1);
  assert.deepEqual(state.launched, []);
});

test('tracked local edits and unrelated branches block installation without launching a worker', async (t) => {
  const { service, state } = await serviceFixture(t);
  await service.check();
  state.installation = { ...state.installation, dirty: true };
  assert.equal((await service.status()).capabilities.canInstall, false);
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  state.installation = { ...state.installation, dirty: false, branch: 'custom-local-branch' };
  assert.equal((await service.status()).capabilities.canInstall, false);
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  assert.deepEqual(state.launched, []);
});

test('concurrent install requests queue only one worker under an exclusive lock', async (t) => {
  const { service, state, store } = await serviceFixture(t);
  await service.check();
  const results = await Promise.allSettled([
    service.install({ targetCommit: updateCommit }),
    service.install({ targetCommit: updateCommit }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected' && result.reason.status === 409).length, 1);
  assert.equal(state.launched.length, 1);
  const job = results.find((result) => result.status === 'fulfilled').value.job;
  assert.equal(job.targetCommit, updateCommit);
  assert.equal(job.state, 'queued');
  assert.equal(job.config, undefined);
  assert.equal((await readJson(path.join(store, 'install.lock'))).id, job.id);
  assert.equal((await readJson(path.join(store, 'install.lock'))).ownerPid, process.pid);
  assert.equal((await service.status()).capabilities.canInstall, false);
  assert.equal(service.isMaintenance(), false);
});

test('failed remote checks sanitize diagnostics and prevent installation of a cached release', async (t) => {
  let failing = false;
  const { service, state } = await serviceFixture(t, {
    remoteCheck: async () => {
      if (failing) throw new Error('DB_PASSWORD=fixture-private-value C:\\private\\token.txt');
      return { commit: updateCommit, subject: 'Actualización comprobada' };
    },
  });
  await service.check();
  failing = true;
  state.now += 31_000;
  await assert.rejects(() => service.check(), (error) => error.status === 503 && error.isPublic && !error.message.includes('fixture-private-value'));
  const status = await service.status();
  assert.equal(typeof status.check.error, 'string');
  assert.equal(JSON.stringify(status).includes('fixture-private-value'), false);
  assert.equal(JSON.stringify(status).includes('token.txt'), false);
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  assert.deepEqual(state.launched, []);
});

test('a worker launch failure leaves the previous installation available and releases its lock', async (t) => {
  const { service, store } = await serviceFixture(t, {
    launchWorker: async () => { throw new Error('private-launch-diagnostics'); },
  });
  await service.check();
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 503 && !error.message.includes('private-launch-diagnostics'));
  await assert.rejects(fs.stat(path.join(store, 'install.lock')), { code: 'ENOENT' });
  const status = await service.status();
  assert.equal(status.installed.commit, installedCommit);
  assert.equal(status.job.state, 'failed');
  assert.equal(status.capabilities.canInstall, true);
  assert.equal(service.isMaintenance(), false);
});

test('public update status omits private worker configuration, backup paths and launch metadata', async (t) => {
  const { service, state } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  const { id } = job;
  await writeJsonAtomic(state.launched[0].jobPath, {
    id, state: 'completed', stage: 'complete', progress: 100, message: 'Actualización terminada.',
    startedAt: '2026-10-03T12:00:00Z', finishedAt: '2026-10-03T12:05:00Z', targetCommit: updateCommit,
    config: { DB_PASSWORD: 'fixture-secret', appRoot: 'C:\\private-install' },
    backupPath: 'C:\\private-backups', workerPid: 123, stack: 'private-stack',
  });
  const status = await service.status();
  assert.equal(status.job.state, 'completed');
  assert.equal(status.history.length, 1);
  const serialized = JSON.stringify(status);
  for (const privateValue of ['fixture-secret', 'private-install', 'private-backups', 'private-stack', 'workerPid', 'config']) {
    assert.equal(serialized.includes(privateValue), false, privateValue);
  }
});

test('maintenance is active during the outage and ends for every terminal update state', async (t) => {
  const { service, state } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  const { id } = job;
  const jobPath = state.launched[0].jobPath;
  for (const stage of ['backing-up', 'installing', 'restarting', 'verifying', 'rolling-back']) {
    await writeJsonAtomic(jobPath, { id, state: 'running', stage });
    assert.equal(service.isMaintenance(), true, stage);
  }
  for (const state of ['completed', 'failed', 'rolled-back']) {
    await writeJsonAtomic(jobPath, { id, state, stage: 'complete' });
    assert.equal(service.isMaintenance(), false, state);
  }
});

test('failed recovery keeps the maintenance gate active and blocks further installation', async (t) => {
  const { service, state } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  await writeJsonAtomic(state.launched[0].jobPath, {
    ...job, state: 'failed', stage: 'complete', recoveryRequired: true,
    message: 'El servicio necesita revisión.',
  });
  assert.equal(service.isMaintenance(), true);
  const status = await service.status();
  assert.equal(status.capabilities.canInstall, false);
  assert.equal(status.job.recoveryRequired, true);
  await assert.rejects(() => service.install({ targetCommit: updateCommit }), (error) => error.status === 409);
  assert.equal(state.launched.length, 1);
});

test('update capabilities enforce the build runtime versions without depending on a browser version', () => {
  for (const version of ['18.20.8', '20.18.0', '22.11.0']) assert.equal(nodeBuildSupported(version), false, version);
  for (const version of ['20.19.0', '22.12.0', '24.19.0']) assert.equal(nodeBuildSupported(version), true, version);
});

test('startup checks run once per server instance and keep an up-to-date installation running', async (t) => {
  const { service, state, store } = await serviceFixture(t);
  state.remote = { ...state.remote, commit: installedCommit };
  const first = service.runStartupUpdate();
  assert.equal(service.runStartupUpdate(), first);
  const result = await first;
  assert.equal(result.state, 'up-to-date');
  assert.equal(state.remoteCalls, 1);
  assert.deepEqual(state.launched, []);
  assert.equal(service.runStartupUpdate(), first);
  const status = await service.status();
  assert.deepEqual(status.automatic, { enabled: true, lastRun: result });
  assert.deepEqual(readJson(path.join(store, 'startup.json')), result);
});

test('concurrent startup calls share one fresh check and start a single background worker', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let remoteCalls = 0;
  const { service, state } = await serviceFixture(t, {
    remoteCheck: async () => {
      remoteCalls++;
      await gate;
      return { commit: updateCommit, subject: 'Una mejora publicada' };
    },
  });
  const first = service.runStartupUpdate();
  assert.equal(service.runStartupUpdate(), first);
  assert.equal(remoteCalls, 1);
  assert.equal((await service.status()).automatic.lastRun.state, 'checking');
  release();
  const result = await first;
  assert.equal(result.state, 'started');
  assert.equal(result.targetCommit, updateCommit);
  assert.equal(result.jobId, (await service.status()).job.id);
  assert.equal(remoteCalls, 2, 'installation revalidates the latest release before launching');
  assert.equal(state.launched.length, 1);
  await service.runStartupUpdate();
  assert.equal(state.launched.length, 1);
});

test('startup checking bypasses a recent manual check cache', async (t) => {
  const { service, state } = await serviceFixture(t);
  state.remote = { ...state.remote, commit: installedCommit };
  await service.check();
  assert.equal(state.remoteCalls, 1);
  await service.runStartupUpdate();
  assert.equal(state.remoteCalls, 2);
  assert.deepEqual(state.launched, []);
});

for (const blocker of ['local-edits', 'unverified-offline-copy', 'wrong-branch', 'runtime']) {
  test(`startup updates preserve existing installation controls: ${blocker}`, async (t) => {
    const { service, state } = await serviceFixture(t, blocker === 'runtime'
      ? { runtime: async () => ({ canInstall: false, reason: 'El servicio PM2 no está disponible.' }) }
      : {});
    if (blocker === 'local-edits') state.installation.dirty = true;
    if (blocker === 'unverified-offline-copy') state.installation.verified = false;
    if (blocker === 'wrong-branch') state.installation.branch = 'local-work';
    const result = await service.runStartupUpdate();
    assert.equal(result.state, 'blocked');
    assert.equal(typeof result.message, 'string');
    assert.equal(state.remoteCalls, 1);
    assert.deepEqual(state.prepared, []);
    assert.deepEqual(state.launched, []);
  });
}

test('startup connection failures publish sanitized diagnostics without starting a worker', async (t) => {
  const { service, state, store } = await serviceFixture(t, {
    remoteCheck: async () => { throw new Error('private-fixture-token C:\\private\\server.txt'); },
  });
  const first = service.runStartupUpdate();
  await assert.rejects(first, (error) => error.isPublic && error.status === 503 && !error.message.includes('private-fixture-token'));
  assert.equal(service.runStartupUpdate(), first);
  const status = await service.status();
  assert.equal(status.automatic.lastRun.state, 'error');
  assert.equal(status.installed.commit, installedCommit);
  assert.deepEqual(state.launched, []);
  const serialized = JSON.stringify(readJson(path.join(store, 'startup.json')));
  for (const secret of ['private-fixture-token', 'server.txt', 'stack']) assert.equal(serialized.includes(secret), false);
});

for (const failedState of ['failed', 'rolled-back']) {
  test(`a new server instance does not automatically retry a release marked ${failedState}`, async (t) => {
    const { service, state, createService } = await serviceFixture(t);
    await service.check();
    const { job } = await service.install({ targetCommit: updateCommit });
    await writeJsonAtomic(state.launched[0].jobPath, { ...job, state: failedState, stage: 'complete' });
    const restarted = createService();
    const result = await restarted.runStartupUpdate();
    assert.equal(result.state, 'blocked');
    assert.equal(state.launched.length, 1);
    const manual = await restarted.install({ targetCommit: updateCommit });
    assert.equal(manual.job.state, 'queued');
    assert.equal(state.launched.length, 2, 'an administrator can explicitly retry after reviewing the result');
  });
}

test('a later release can start automatically after an earlier release failed', async (t) => {
  const { service, state, createService } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  await writeJsonAtomic(state.launched[0].jobPath, { ...job, state: 'failed', stage: 'complete' });
  state.remote = { ...state.remote, commit: 'c'.repeat(40) };
  const result = await createService().runStartupUpdate();
  assert.equal(result.state, 'started');
  assert.equal(result.targetCommit, 'c'.repeat(40));
  assert.equal(state.launched.length, 2);
});

test('a restarted server releases an orphaned request only when its owner is known to have exited', async (t) => {
  const ownerPid = 24680;
  const inspectedPids = [];
  const { state, store, createService } = await serviceFixture(t, {
    isProcessRunning: (pid) => { inspectedPids.push(pid); return false; },
  });
  const orphanId = '11111111-1111-4111-8111-111111111111';
  writeJsonAtomic(path.join(store, 'install.lock'), { id: orphanId, ownerPid });
  const result = await createService().runStartupUpdate();
  assert.equal(result.state, 'started');
  assert.deepEqual(inspectedPids, [ownerPid]);
  assert.equal(state.launched.length, 1);
  const lock = readJson(path.join(store, 'install.lock'));
  assert.equal(lock.id, result.jobId);
  assert.equal(lock.ownerPid, process.pid);
});

for (const owner of [{ ownerPid: 24680 }, {}, { ownerPid: 0 }, { ownerPid: '24680' }]) {
  test(`orphaned requests retain their lock when the owner is alive or unidentified: ${JSON.stringify(owner)}`, async (t) => {
    let inspected = 0;
    const { state, store, createService } = await serviceFixture(t, {
      isProcessRunning: () => { inspected++; return true; },
    });
    const lock = { id: '11111111-1111-4111-8111-111111111111', ...owner };
    writeJsonAtomic(path.join(store, 'install.lock'), lock);
    const result = await createService().runStartupUpdate();
    assert.equal(result.state, 'blocked');
    assert.deepEqual(readJson(path.join(store, 'install.lock')), lock);
    assert.equal(inspected, Number.isInteger(owner.ownerPid) && owner.ownerPid > 0 ? 1 : 0);
    assert.deepEqual(state.launched, []);
  });
}

for (const response of ['ESRCH', 'EPERM', 'unknown']) {
  test(`default process probing releases an orphaned request only for ESRCH: ${response}`, async (t) => {
    const { store, createService } = await serviceFixture(t);
    const lock = { id: '11111111-1111-4111-8111-111111111111', ownerPid: 24680 };
    writeJsonAtomic(path.join(store, 'install.lock'), lock);
    t.mock.method(process, 'kill', (pid, signal) => {
      assert.equal(pid, lock.ownerPid);
      assert.equal(signal, 0);
      throw Object.assign(new Error('probe response'), response === 'unknown' ? {} : { code: response });
    });
    const restarted = createService();
    const status = await restarted.status();
    assert.equal(status.capabilities.canInstall, response === 'ESRCH');
    assert.deepEqual(readJson(path.join(store, 'install.lock')), response === 'ESRCH' ? null : lock);
  });
}

test('an unreadable worker journal is preserved even when the request owner exited', async (t) => {
  let inspected = 0;
  const { service, state, store, createService } = await serviceFixture(t, {
    isProcessRunning: () => { inspected++; return false; },
  });
  await service.check();
  await service.install({ targetCommit: updateCommit });
  const lock = readJson(path.join(store, 'install.lock'));
  await fs.writeFile(state.launched[0].jobPath, '{incomplete worker journal');
  const result = await createService().runStartupUpdate();
  assert.equal(result.state, 'blocked');
  assert.deepEqual(readJson(path.join(store, 'install.lock')), lock);
  assert.equal(inspected, 0);
  assert.equal(state.launched.length, 1);
});

test('server restarts during installation skip automatic checking and retain the running worker', async (t) => {
  const { service, state, createService } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  await writeJsonAtomic(state.launched[0].jobPath, { ...job, state: 'running', stage: 'verifying' });
  const before = state.remoteCalls;
  const restarted = createService();
  assert.equal((await restarted.runStartupUpdate()).state, 'skipped');
  assert.equal(state.remoteCalls, before);
  assert.equal(state.launched.length, 1);
  assert.equal(restarted.isMaintenance(), true);
});

test('a recovery that needs attention blocks startup updates before contacting the source', async (t) => {
  const { service, state, createService } = await serviceFixture(t);
  await service.check();
  const { job } = await service.install({ targetCommit: updateCommit });
  await writeJsonAtomic(state.launched[0].jobPath, { ...job, state: 'failed', recoveryRequired: true });
  const before = state.remoteCalls;
  assert.equal((await createService().runStartupUpdate()).state, 'blocked');
  assert.equal(state.remoteCalls, before);
  assert.equal(state.launched.length, 1);
});

test('disabled startup updates do not inspect or contact the source', async (t) => {
  let inspected = 0;
  const { service, state } = await serviceFixture(t, {
    autoUpdateOnStartup: false,
    inspect: async () => { inspected++; throw new Error('inspection should not run'); },
  });
  assert.equal((await service.runStartupUpdate()).state, 'skipped');
  assert.equal(inspected, 0);
  assert.equal(state.remoteCalls, 0);
  assert.deepEqual(state.launched, []);
  assert.equal((await service.status()).automatic.enabled, false);
});

test('closing the server before startup checking avoids all network and worker activity', async (t) => {
  const { service, state } = await serviceFixture(t);
  assert.equal((await service.runStartupUpdate({ shouldContinue: () => false })).state, 'skipped');
  assert.equal(state.remoteCalls, 0);
  assert.deepEqual(state.launched, []);
});

for (const cancelAt of ['startup-check', 'install-check', 'prepare-worker']) {
  test(`closing during ${cancelAt} cancels automatic installation and releases its lock`, async (t) => {
    let continuing = true;
    let remoteCalls = 0;
    const { service, state, store } = await serviceFixture(t, {
      remoteCheck: async () => {
        remoteCalls++;
        if ((cancelAt === 'startup-check' && remoteCalls === 1) ||
            (cancelAt === 'install-check' && remoteCalls === 2)) continuing = false;
        return { commit: updateCommit };
      },
      ...(cancelAt === 'prepare-worker' ? { prepareWorker: async () => {
        continuing = false;
        return { workerRoot: os.tmpdir(), scriptPath: path.join(os.tmpdir(), 'fixture-worker.js') };
      } } : {}),
    });
    const result = await service.runStartupUpdate({ shouldContinue: () => continuing });
    assert.equal(result.state, 'skipped');
    assert.deepEqual(state.launched, []);
    assert.equal(readJson(path.join(store, 'install.lock')), null);
    assert.equal((await service.status()).job, null);
  });
}
