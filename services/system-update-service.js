'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { SOURCE, SHA, inspectInstallation, fetchLatestCommit } = require('./system-update-source');
const { readJson, writeJsonAtomic, updateJob, releaseLock } = require('./system-update-storage');

const terminalStates = new Set(['completed', 'failed', 'rolled-back']);
const maintenanceStages = new Set(['backing-up', 'installing', 'restarting', 'verifying', 'rolling-back']);
let pm2Queue = Promise.resolve();

function publicError(status, message) {
  return Object.assign(new Error(message), { status, statusCode: status, isPublic: true });
}

function canonical(file) {
  try { return fs.realpathSync.native(file).toLowerCase(); }
  catch { return path.resolve(file).toLowerCase(); }
}

function defaultIsProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // A permission error or an unknown response cannot prove the owner exited.
    return error.code !== 'ESRCH';
  }
}

// PM2's client is a singleton. Serialize connections so an unrelated status
// request cannot disconnect the client while another request launches a worker.
function withPm2(callback) {
  const task = pm2Queue.then(async () => {
    const pm2 = require('pm2');
    const call = (method, ...args) => new Promise((resolve, reject) => pm2[method](...args, (error, result) => error ? reject(error) : resolve(result)));
    await call('connect');
    try { return await callback(call); } finally { await call('disconnect').catch(() => {}); }
  });
  pm2Queue = task.catch(() => {});
  return task;
}

function nodeBuildSupported(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19);
}

async function defaultRuntime(appRoot) {
  if (!nodeBuildSupported()) return { canInstall: false, reason: 'El servidor necesita una versión de Node.js compatible con la compilación del sistema.' };
  if (!/^\d+$/.test(String(process.env.pm_id ?? ''))) return { canInstall: false, reason: 'Esta instalación debe ejecutarse con el servicio PM2 para poder reiniciarse durante una actualización.' };
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const unixNpmCli = path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js');
  if (!fs.existsSync(npmCli) && !fs.existsSync(unixNpmCli)) return { canInstall: false, reason: 'No se encontró npm en el servidor para preparar las actualizaciones.' };
  try {
    return await withPm2(async (call) => {
      const list = await call('list');
      const matches = list.filter((entry) => entry.name === 'papeleria-sistema' &&
        canonical(entry.pm2_env?.pm_cwd || '') === canonical(appRoot) &&
        canonical(entry.pm2_env?.pm_exec_path || '') === canonical(path.join(appRoot, 'server.js')));
      const current = matches[0];
      if (matches.length !== 1 || current.pid !== process.pid || current.pm2_env?.status !== 'online' || current.pm2_env?.exec_mode !== 'fork_mode') {
        return { canInstall: false, reason: 'No se pudo identificar el servicio de esta instalación. Revisa su configuración de arranque.' };
      }
      return { canInstall: true, reason: null, pm2Name: current.name, pm2Id: current.pm_id };
    });
  } catch {
    return { canInstall: false, reason: 'No se pudo conectar con el servicio que reinicia el sistema.' };
  }
}

function defaultPrepareWorker({ appRoot, workspaceRoot, id }) {
  const workerRoot = path.join(workspaceRoot, 'workers', id);
  fs.mkdirSync(workerRoot, { recursive: true });
  for (const relative of ['scripts/update-worker.js', 'services/update-runner.js', 'services/system-update-source.js', 'services/system-update-storage.js']) {
    const destination = path.join(workerRoot, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(appRoot, relative), destination, fs.constants.COPYFILE_EXCL);
  }
  return { workerRoot, scriptPath: path.join(workerRoot, 'scripts', 'update-worker.js') };
}

async function defaultLaunchWorker({ workerRoot, scriptPath, jobPath, id, workspaceRoot, shouldContinue = () => true }) {
  const logs = path.join(workspaceRoot, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  // The daemon spawns this process as a sibling of the application. An ordinary
  // detached child is killed by PM2's Windows taskkill /T when the app stops.
  return withPm2(async (call) => {
    if (!shouldContinue()) throw publicError(409, 'La comprobación automática se canceló porque el sistema se está cerrando.');
    const workers = await call('start', {
      name: `sistema-update-${id}`, script: scriptPath, cwd: workerRoot,
      args: [jobPath], interpreter: process.execPath, exec_mode: 'fork', instances: 1,
      autorestart: false, watch: false, windowsHide: true,
      out_file: path.join(logs, `${id}-out.log`), error_file: path.join(logs, `${id}-error.log`),
      env: { NODE_ENV: 'production' },
    });
    return { name: `sistema-update-${id}`, pid: workers?.[0]?.pid || null };
  });
}

function publicJob(job) {
  if (!job || typeof job.id !== 'string') return null;
  return Object.fromEntries(['id', 'state', 'stage', 'progress', 'message', 'startedAt', 'finishedAt', 'targetCommit', 'error', 'rollback', 'recoveryRequired'].map((key) => [key, job[key] ?? null]));
}

function createSystemUpdateService({
  appRoot = path.resolve(__dirname, '..'), apiPort = Number(process.env.PORT || 3000),
  autoUpdateOnStartup = process.env.SYSTEM_AUTO_UPDATE !== 'false' && process.env.NODE_ENV !== 'test',
  remoteCheck = fetchLatestCommit, inspect = inspectInstallation, runtime = defaultRuntime,
  launchWorker = defaultLaunchWorker, prepareWorker = defaultPrepareWorker, clock = () => Date.now(),
  isProcessRunning = defaultIsProcessRunning,
} = {}) {
  appRoot = path.resolve(appRoot);
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new TypeError('El puerto de actualizaciones no es válido.');
  const store = path.join(appRoot, 'data', 'updates');
  const lockPath = path.join(store, 'install.lock');
  const checkPath = path.join(store, 'check.json');
  const startupPath = path.join(store, 'startup.json');
  const currentPath = path.join(store, 'current.json');
  const workspaceRoot = path.join(path.dirname(appRoot), `.sistema-updates-${createHash('sha256').update(appRoot.toLowerCase()).digest('hex').slice(0, 12)}`);
  const jobsRoot = path.join(workspaceRoot, 'jobs');
  const jobFile = (id) => path.join(jobsRoot, id, 'job.json');
  let checking;
  let runtimeResult;
  let runtimeCheckedAt = 0;
  let startupRun;

  function currentJob() {
    const marker = readJson(currentPath);
    if (!/^[a-f0-9-]{36}$/i.test(marker?.id || '')) return null;
    return readJson(jobFile(marker.id));
  }

  async function capabilities(installation) {
    const job = currentJob();
    if (job?.recoveryRequired) return { canInstall: false, reason: 'La recuperación de la actualización necesita revisión antes de volver a utilizar el sistema.' };
    if (job && !terminalStates.has(job.state)) return { canInstall: false, reason: 'Hay una actualización en curso. Espera a que termine.' };
    if (fs.existsSync(lockPath)) {
      const owner = readJson(lockPath);
      const validOwner = /^[a-f0-9-]{36}$/i.test(owner?.id || '');
      const ownerJobPath = validOwner ? jobFile(owner.id) : null;
      const ownerJob = ownerJobPath && readJson(ownerJobPath);
      if (ownerJob && terminalStates.has(ownerJob.state)) releaseLock(lockPath, owner.id);
      else if (ownerJobPath && !fs.existsSync(ownerJobPath) &&
          Number.isInteger(owner.ownerPid) && owner.ownerPid > 0 &&
          isProcessRunning(owner.ownerPid) === false) {
        // Only a request interrupted before it created a worker journal is
        // safe to discard. Existing or unreadable journals require review.
        releaseLock(lockPath, owner.id);
      }
      else return { canInstall: false, reason: 'Hay otra solicitud de actualización en curso.' };
    }
    if (!installation?.commit || !installation.files?.length) return { canInstall: false, reason: 'No se pudo identificar la versión instalada. Esta copia necesita un paquete con su identificación de versión.' };
    if (installation.git === false && installation.verified === false) return { canInstall: false, reason: 'Esta copia necesita un paquete con la verificación de sus archivos antes de poder actualizarse automáticamente.' };
    if (installation.dirty) return { canInstall: false, reason: 'Hay cambios locales en los archivos del sistema. Deben guardarse antes de instalar una actualización.' };
    if (installation.branch !== SOURCE.branch && installation.branch !== 'HEAD') return { canInstall: false, reason: 'Esta instalación usa un canal distinto de main.' };
    if (!runtimeResult || clock() - runtimeCheckedAt > 30000) {
      runtimeResult = await runtime(appRoot);
      runtimeCheckedAt = clock();
    }
    return { canInstall: Boolean(runtimeResult.canInstall), reason: runtimeResult.reason || null };
  }

  async function status() {
    let installation;
    try { installation = await inspect(appRoot); }
    catch { installation = { commit: null, version: readJson(path.join(appRoot, 'package.json'), {}).version, branch: SOURCE.branch, files: [] }; }
    const checkRecord = readJson(checkPath);
    const latest = checkRecord?.latest;
    const available = SHA.test(latest?.commit) && latest.commit !== installation.commit ? {
      commit: latest.commit, shortCommit: latest.commit.slice(0, 7), subject: latest.subject,
      date: latest.date || null, compareUrl: installation.commit ? `https://github.com/${SOURCE.repository}/compare/${installation.commit}...${latest.commit}` : null,
    } : null;
    let names = [];
    try { names = fs.readdirSync(jobsRoot).filter((name) => /^[a-f0-9-]{36}$/i.test(name)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const jobs = names.map((name) => readJson(jobFile(name))).filter(Boolean);
    const history = jobs.filter((job) => terminalStates.has(job.state)).sort((a, b) => String(b.finishedAt || b.startedAt).localeCompare(String(a.finishedAt || a.startedAt))).slice(0, 10).map(publicJob);
    return {
      installed: { commit: installation.commit, shortCommit: installation.commit?.slice(0, 7) || null, version: installation.version || 'Sin identificar', branch: installation.branch },
      source: SOURCE, available, check: checkRecord ? { checkedAt: checkRecord.checkedAt, error: checkRecord.error || null } : null,
      automatic: { enabled: Boolean(autoUpdateOnStartup), lastRun: readJson(startupPath) || null },
      capabilities: await capabilities(installation), job: publicJob(currentJob()), history,
    };
  }

  async function performCheck({ fresh = false } = {}) {
    if (checking) return checking;
    const saved = readJson(checkPath);
    if (!fresh && saved?.latest && !saved.error && clock() - Date.parse(saved.checkedAt) < 30000) return saved.latest;
    checking = (async () => {
      try {
        const latest = await remoteCheck(SOURCE);
        if (!SHA.test(latest?.commit)) throw new Error('Invalid version');
        const clean = { commit: latest.commit, shortCommit: latest.commit.slice(0, 7), subject: String(latest.subject || 'Actualización del sistema').slice(0, 300), date: latest.date || null };
        writeJsonAtomic(checkPath, { latest: clean, checkedAt: new Date(clock()).toISOString(), error: null });
        return clean;
      } catch {
        const message = 'No se pudo consultar el origen de actualizaciones. Revisa la conexión a internet e inténtalo de nuevo.';
        writeJsonAtomic(checkPath, { latest: saved?.latest || null, checkedAt: new Date(clock()).toISOString(), error: message });
        throw publicError(503, message);
      } finally { checking = null; }
    })();
    return checking;
  }

  async function check() {
    await performCheck();
    return status();
  }

  async function install({ targetCommit, shouldContinue = () => true } = {}) {
    const assertContinuing = () => {
      if (!shouldContinue()) throw publicError(409, 'La comprobación automática se canceló porque el sistema se está cerrando.');
    };
    assertContinuing();
    if (typeof targetCommit !== 'string' || !SHA.test(targetCommit)) throw publicError(400, 'Selecciona una versión válida antes de instalar.');
    const checked = readJson(checkPath);
    if (checked?.error || checked?.latest?.commit !== targetCommit || clock() - Date.parse(checked.checkedAt) > 60 * 60_000) {
      throw publicError(409, 'Busca actualizaciones de nuevo antes de instalar esta versión.');
    }
    const installation = await inspect(appRoot);
    assertContinuing();
    const allowed = await capabilities(installation);
    assertContinuing();
    if (!allowed.canInstall) throw publicError(409, allowed.reason);
    if (targetCommit === installation.commit) throw publicError(409, 'Esta versión ya está instalada.');
    const id = randomUUID();
    fs.mkdirSync(store, { recursive: true });
    try { fs.writeFileSync(lockPath, JSON.stringify({ id, ownerPid: process.pid, createdAt: new Date(clock()).toISOString() }), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code === 'EEXIST') throw publicError(409, 'Hay otra actualización en curso.'); throw error; }
    const jobPath = jobFile(id);
    let launched = false;
    try {
      const latest = await performCheck({ fresh: true });
      assertContinuing();
      if (latest.commit !== targetCommit) throw publicError(409, 'Se publicó otra versión. Busca actualizaciones de nuevo para revisarla.');
      const running = await runtime(appRoot);
      assertContinuing();
      if (!running.canInstall) throw publicError(409, running.reason || 'No se pudo identificar el servicio de esta instalación.');
      fs.mkdirSync(workspaceRoot, { recursive: true });
      if (fs.lstatSync(workspaceRoot).isSymbolicLink()) throw publicError(409, 'No se pudo preparar un directorio seguro para la actualización.');
      const worker = await prepareWorker({ appRoot, workspaceRoot, id });
      assertContinuing();
      const job = writeJsonAtomic(jobPath, {
        id, state: 'queued', stage: 'checking', progress: 0,
        message: 'La actualización está en espera de preparación.', startedAt: new Date(clock()).toISOString(),
        finishedAt: null, targetCommit, error: null, rollback: null,
        config: { appRoot, workspaceRoot, jobPath, targetCommit, source: SOURCE, updateId: id, id, healthPort: apiPort, pm2Name: running.pm2Name || 'papeleria-sistema', lockPath },
      });
      writeJsonAtomic(currentPath, { id });
      assertContinuing();
      const workerProcess = await launchWorker({ ...worker, jobPath, id, workspaceRoot, shouldContinue });
      launched = true;
      // Keep launch metadata out of the mutable worker journal: replacing a
      // just-started worker's record could otherwise erase its first progress.
      writeJsonAtomic(path.join(store, 'workers', `${id}.json`), workerProcess || {});
      return { job: publicJob(readJson(jobPath, job)) };
    } catch (error) {
      if (!launched) {
        if (fs.existsSync(jobPath)) {
          const cancelled = !shouldContinue();
          updateJob(jobPath, { state: 'failed', stage: 'failed', finishedAt: new Date(clock()).toISOString(),
            cancelled, message: cancelled ? 'La actualización automática se canceló porque el sistema se está cerrando.' : 'No se pudo iniciar la actualización. La versión instalada sigue disponible.',
            error: cancelled ? null : 'No se pudo iniciar la actualización. La versión instalada sigue disponible.' });
        }
        releaseLock(lockPath, id);
      }
      if (error.isPublic) throw error;
      throw publicError(503, 'No se pudo iniciar la actualización. La versión instalada sigue disponible.');
    }
  }

  function runStartupUpdate({ shouldContinue = () => true } = {}) {
    if (startupRun) return startupRun;
    startupRun = (async () => {
      let targetCommit;
      const record = (state, message, details = {}) => writeJsonAtomic(startupPath, {
        state, message, checkedAt: new Date(clock()).toISOString(),
        ...(targetCommit ? { targetCommit } : {}), ...details,
      });
      const cancelled = () => record('skipped', 'La comprobación automática se canceló porque el sistema se está cerrando.');
      const existingJob = () => {
        const job = currentJob();
        if (job?.recoveryRequired) {
          return record('blocked', 'La recuperación de la actualización necesita revisión antes de volver a actualizar automáticamente.');
        }
        if (job && !terminalStates.has(job.state)) {
          return record('skipped', 'Hay una actualización en curso. La comprobación automática esperará al próximo inicio.');
        }
        return null;
      };
      if (!autoUpdateOnStartup) return record('skipped', 'Las actualizaciones automáticas al iniciar están desactivadas.');
      if (!shouldContinue()) return cancelled();
      try {
        const pending = existingJob();
        if (pending) return pending;
        record('checking', 'Comprobando actualizaciones automáticamente al iniciar.');
        const latest = await performCheck({ fresh: true });
        if (!shouldContinue()) return cancelled();
        targetCommit = latest.commit;
        const installation = await inspect(appRoot);
        if (!shouldContinue()) return cancelled();
        const active = existingJob();
        if (active) return active;
        if (targetCommit === installation.commit) {
          return record('up-to-date', 'El sistema ya tiene la versión más reciente.');
        }
        const previous = currentJob();
        if (previous && !previous.cancelled && ['failed', 'rolled-back'].includes(previous.state) && previous.targetCommit === targetCommit) {
          return record('blocked', 'Esta versión ya falló o se recuperó anteriormente. Revisa el resultado antes de volver a instalarla manualmente.');
        }
        const allowed = await capabilities(installation);
        if (!shouldContinue()) return cancelled();
        if (!allowed.canInstall) return record('blocked', allowed.reason || 'Esta instalación todavía no reúne los requisitos para actualizarse automáticamente.');
        if (!shouldContinue()) return cancelled();
        const result = await install({ targetCommit, shouldContinue });
        return record('started', 'La actualización automática se inició en segundo plano.', { jobId: result.job.id });
      } catch (error) {
        if (!shouldContinue()) return cancelled();
        const message = 'No se pudo completar la comprobación automática. Revisa el módulo de actualizaciones; el sistema puede seguir funcionando.';
        record('error', message);
        throw publicError(503, message);
      }
    })();
    return startupRun;
  }

  function isMaintenance() {
    const job = currentJob();
    return Boolean(job && (job.recoveryRequired || (!terminalStates.has(job.state) && maintenanceStages.has(job.stage))));
  }

  return { status, check, install, isMaintenance, runStartupUpdate };
}

module.exports = { createSystemUpdateService, defaultRuntime, defaultLaunchWorker, defaultPrepareWorker, nodeBuildSupported, publicJob };
