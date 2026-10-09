'use strict';

// This module deliberately uses only Node built-ins: a detached copy continues
// running while the application and its node_modules are replaced.
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const PROTECTED_ROOTS = new Set([
  '.git', '.agents', '.gemini', '.playwright', '.playwright-cli', '.worktrees',
  '.superpowers', 'data', 'uploads', 'backups', 'logs', 'csv', 'node_modules',
]);
const REQUIRED_FILES = ['package.json', 'package-lock.json', 'server.js',
  'ecosystem.config.js', 'frontend/package.json', 'frontend/package-lock.json'];

function isWithin(parent, candidate) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative !== '' && !relative.startsWith(`..${path.sep}`) &&
    relative !== '..' && !path.isAbsolute(relative);
}

function managedPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || /[\0:\r\n]/.test(value) ||
      value.startsWith('/') || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('El paquete contiene una ruta de archivo no válida.');
  }
  const parts = value.split('/');
  const lower = value.toLowerCase();
  if (PROTECTED_ROOTS.has(parts[0].toLowerCase()) ||
      parts.some((part) => /^\.env(?:\.|$)/i.test(part)) ||
      lower === 'config/.active_port' ||
      lower === 'frontend/node_modules' || lower.startsWith('frontend/node_modules/') ||
      /^frontend\/\.(?:ui|design)-review-/.test(lower) ||
      /(?:^|\/)(?:\.jwt-secret|\.ds_store|thumbs\.db)$/i.test(value) ||
      /\.(?:log|tmp)$/i.test(value)) {
    throw new Error('El paquete intenta modificar datos o configuración local.');
  }
  return value;
}

function normalizeManifest(values) {
  if (!Array.isArray(values) || values.length > 100_000) {
    throw new Error('El paquete no contiene un inventario de archivos válido.');
  }
  const seen = new Set();
  return values.map(managedPath).filter((file) => {
    const key = file.toLowerCase();
    if (seen.has(key)) throw new Error('El paquete contiene nombres de archivo duplicados.');
    seen.add(key);
    return true;
  }).sort();
}

async function assertNoLinks(root, relative) {
  let cursor = path.resolve(root);
  for (const segment of relative.split('/')) {
    cursor = path.join(cursor, segment);
    try {
      const stat = await fs.lstat(cursor);
      if (stat.isSymbolicLink()) throw new Error('No se actualizan archivos mediante enlaces simbólicos.');
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
  }
}

async function listFiles(root, prefix = '') {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const files = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error('El paquete contiene un enlace simbólico.');
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(path.join(root, entry.name), relative));
    else if (entry.isFile()) files.push(relative);
    else throw new Error('El paquete contiene un archivo especial no permitido.');
  }
  return files.sort();
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of fsSync.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function migrationFingerprint(appRoot) {
  const base = path.join(appRoot, 'database', 'migrations');
  const files = await listFiles(base);
  const hashes = [];
  const normalizedHash = async (file) => createHash('sha256')
    .update((await fs.readFile(file, 'utf8')).replace(/\r\n/g, '\n'))
    .digest('hex');
  for (const file of files) hashes.push([`database/migrations/${file}`, await normalizedHash(path.join(base, file))]);
  const migrationRunner = path.join(appRoot, 'scripts/migrate.js');
  try { hashes.push(['scripts/migrate.js', await normalizedHash(migrationRunner)]); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return JSON.stringify(hashes);
}

function preparationEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([key]) =>
    !/^DB_/i.test(key) && !/^(?:JWT_SECRET|MYSQL_PWD)$/i.test(key)));
}

function findNpmCli() {
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
    process.env.npm_execpath,
  ];
  const cli = candidates.find((candidate) => candidate && /npm-cli\.js$/i.test(candidate) && fsSync.existsSync(candidate));
  if (!cli) throw new Error('No se encontró npm junto al runtime de Node.js.');
  return cli;
}

async function runCommand(executable, args, { cwd, env, logPath, timeoutMs = 20 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd, env: env || process.env, shell: false, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    const capture = (chunk) => {
      output = (output + chunk.toString('utf8')).slice(-128_000);
      if (logPath) fs.appendFile(logPath, chunk).catch(() => {});
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('Una operación de actualización excedió el tiempo permitido.'));
    }, timeoutMs);
    timer.unref();
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error); else resolve({ output });
    }
    child.once('error', () => finish(new Error('No se pudo iniciar una herramienta de actualización.')));
    child.once('close', (code) => finish(code === 0 ? null : new Error(`Una herramienta de actualización terminó con código ${code}.`)));
  });
}

async function healthcheck({ port, timeoutMs = 90_000, fetchImpl = fetch, delayImpl = delay } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const signal = AbortSignal.timeout(Math.min(5_000, Math.max(1, deadline - Date.now())));
      const ready = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal, redirect: 'error' });
      if (ready.ok && (await ready.json()).status === 'ready') {
        const page = await fetchImpl(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
        if (page.ok && /<html[\s>]/i.test(await page.text())) return;
      }
    } catch (_error) { /* The new process may still be opening its port. */ }
    await delayImpl(1_000);
  }
  throw new Error('El sistema actualizado no respondió a la verificación de inicio.');
}

async function createDatabaseBackup({ appRoot, backupDir, execute, workerPath, logPath }) {
  const result = await execute(process.execPath, [workerPath, '--backup', appRoot, backupDir], {
    cwd: appRoot, logPath, timeoutMs: 15 * 60_000,
  });
  const line = result.output.trim().split(/\r?\n/).at(-1);
  let backup;
  try { backup = JSON.parse(line); } catch (_error) { throw new Error('No se pudo verificar el respaldo de la base de datos.'); }
  if (!backup || !isWithin(backupDir, backup.filePath) || !/^[a-f0-9]{64}$/.test(backup.sha256 || '')) {
    throw new Error('El respaldo devolvió un resultado no verificable.');
  }
  const stat = await fs.lstat(backup.filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 ||
      await hashFile(backup.filePath) !== backup.sha256) {
    throw new Error('El respaldo de la base de datos está incompleto o no coincide con su hash.');
  }
  return { filePath: backup.filePath, size: stat.size, sha256: backup.sha256 };
}

async function copyFileWithin(sourceRoot, targetRoot, relative) {
  await assertNoLinks(sourceRoot, relative);
  await assertNoLinks(targetRoot, relative);
  const source = path.join(sourceRoot, relative);
  const target = path.join(targetRoot, relative);
  const stat = await fs.lstat(source);
  if (!stat.isFile()) throw new Error('El inventario contiene un archivo inexistente.');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
}

async function runUpdate(options, dependencies = {}) {
  const { appRoot: originalRoot, workspaceRoot: originalWorkspace, targetCommit,
    jobPath, source, lockPath, pm2Name = 'papeleria-sistema' } = options;
  const updateId = options.updateId || options.id;
  const appRoot = path.resolve(originalRoot);
  const workspaceRoot = path.resolve(originalWorkspace);
  if (!/^[a-f0-9]{40}$/i.test(targetCommit || '') || !/^[a-z0-9_-]{6,100}$/i.test(updateId || '') ||
      pm2Name !== 'papeleria-sistema' || appRoot === workspaceRoot ||
      isWithin(appRoot, workspaceRoot) || !isWithin(workspaceRoot, jobPath) || isWithin(appRoot, jobPath)) {
    throw new Error('La configuración de la actualización no es válida.');
  }
  const jobDirectory = path.dirname(jobPath);
  const backupRoot = path.join(jobDirectory, 'recovery');
  const snapshotRoot = path.join(backupRoot, 'application');
  const logPath = path.join(jobDirectory, 'worker.log');
  await fs.mkdir(snapshotRoot, { recursive: true });
  const storage = dependencies.storage || require('./system-update-storage');
  const patch = dependencies.updateJob || storage.updateJob;
  const execute = dependencies.runCommand || runCommand;
  const prepareSource = dependencies.prepareSource || require('./system-update-source').prepareUpdateSource;
  const probe = dependencies.healthcheck || healthcheck;
  const backup = dependencies.createDatabaseBackup || createDatabaseBackup;
  const workerPath = dependencies.workerPath || path.resolve(__dirname, '../scripts/update-worker.js');
  const npmCli = dependencies.npmCli || findNpmCli();
  let prepared;
  let changedFiles = [];
  let snapshot = [];
  let serviceStopped = false;
  let installationStarted = false;
  let gitHeadChanged = false;
  let previousMarker;
  let markerWritten = false;
  const dependencyMoves = [];
  let databaseBackup;
  const progress = async (stage, message, percentage) => patch(jobPath, {
    state: 'running', stage, message, progress: percentage, updatedAt: new Date().toISOString(),
  });
  const command = (args, cwd = appRoot, extra = {}) => execute(process.execPath, args, { cwd, logPath, ...extra });
  const pm2 = (args) => command([path.join(appRoot, 'node_modules/pm2/bin/pm2'), ...args]);
  const git = (args) => execute(prepared.git?.executable || 'git', ['-C', appRoot, ...args], { cwd: appRoot, logPath });
  try {
    await progress('downloading', 'Descargando la versión aprobada.', 10);
    prepared = await prepareSource({ appRoot, workspaceRoot, targetCommit, source, updateId,
      onProgress: (details) => progress('downloading',
        typeof details === 'string' ? details : String(details?.message || 'Descargando la versión aprobada.'), 15) });
    const stagePath = path.resolve(prepared.stagePath);
    if (!isWithin(workspaceRoot, stagePath) || isWithin(appRoot, stagePath)) {
      throw new Error('La versión descargada no está en una carpeta aislada válida.');
    }
    const files = normalizeManifest(prepared.files);
    const previousFiles = normalizeManifest(prepared.previousFiles);
    for (const relative of REQUIRED_FILES) {
      if (!files.includes(relative)) throw new Error('La descarga no contiene todos los archivos del sistema.');
    }
    for (const relative of files) {
      await assertNoLinks(stagePath, relative);
      if (!(await fs.lstat(path.join(stagePath, relative))).isFile()) {
        throw new Error('El inventario de la descarga no coincide con sus archivos.');
      }
    }
    if (await migrationFingerprint(appRoot) !== await migrationFingerprint(stagePath)) {
      throw new Error('Esta versión cambia la estructura de la base de datos y requiere un ensayo de migración.');
    }
    // GitHub archives use LF; existing Windows migration files may use CRLF.
    // Migration history stores the raw file hash, so unchanged code must retain
    // the installed bytes when it is loaded by the new process.
    const migrationFiles = (await listFiles(path.join(appRoot, 'database/migrations')))
      .map((file) => `database/migrations/${file}`);
    try { await fs.access(path.join(appRoot, 'scripts/migrate.js')); migrationFiles.push('scripts/migrate.js'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const relative of migrationFiles) await copyFileWithin(appRoot, stagePath, relative);
    await progress('preparing', 'Preparando dependencias y la interfaz sin interrumpir el sistema.', 25);
    const preparationOptions = { env: preparationEnvironment() };
    await command([npmCli, 'ci', '--no-audit', '--no-fund'], stagePath, preparationOptions);
    await command([npmCli, '--prefix', 'frontend', 'ci', '--include=dev', '--no-audit', '--no-fund'], stagePath, preparationOptions);
    await command([npmCli, '--prefix', 'frontend', 'run', 'build'], stagePath, preparationOptions);
    const frontendPackage = JSON.parse(await fs.readFile(path.join(stagePath, 'frontend/package.json'), 'utf8'));
    if (typeof frontendPackage.scripts?.['check:compat'] === 'string') {
      await command([npmCli, '--prefix', 'frontend', 'run', 'check:compat'], stagePath, preparationOptions);
    }
    const oldBuiltFiles = (await listFiles(path.join(appRoot, 'frontend/dist'))).map((file) => `frontend/dist/${file}`);
    // Existing browser tabs may request a lazy chunk from the previous build.
    // Keep hashed assets available until a later maintenance cleanup.
    for (const relative of oldBuiltFiles.filter((file) => file.startsWith('frontend/dist/assets/'))) {
      try { await fs.access(path.join(stagePath, relative)); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await copyFileWithin(appRoot, stagePath, relative);
      }
    }
    const builtFiles = (await listFiles(path.join(stagePath, 'frontend/dist'))).map((file) => `frontend/dist/${file}`);
    if (!builtFiles.includes('frontend/dist/index.html')) throw new Error('La interfaz compilada está incompleta.');
    const allFiles = normalizeManifest([...files.filter((file) => !file.startsWith('frontend/dist/')), ...builtFiles]);
    const previousManaged = new Set([...previousFiles, ...oldBuiltFiles]);
    for (const relative of allFiles) {
      await assertNoLinks(stagePath, relative);
      await assertNoLinks(appRoot, relative);
      if (!previousManaged.has(relative)) {
        try {
          await fs.lstat(path.join(appRoot, relative));
          throw new Error('Hay un archivo local que coincide con la actualización; se conservó sin cambios.');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
    changedFiles = [...new Set([...previousManaged, ...allFiles])].sort();
    if (prepared.git) {
      const head = await git(['rev-parse', 'HEAD']);
      const dirty = await git(['status', '--porcelain', '--untracked-files=no']);
      if (head.output.trim() !== prepared.previousCommit || dirty.output.trim()) {
        throw new Error('El código local cambió durante la preparación; se conservó sin cambios.');
      }
    }
    await progress('backing-up', 'Pausando el servicio para crear un respaldo completo y verificado.', 50);
    await pm2(['stop', pm2Name]);
    serviceStopped = true;
    databaseBackup = await backup({ appRoot, backupDir: path.join(backupRoot, 'database'),
      execute, workerPath, logPath });
    for (const relative of changedFiles) {
      await assertNoLinks(appRoot, relative);
      let existed = false;
      try {
        const stat = await fs.lstat(path.join(appRoot, relative));
        if (!stat.isFile()) throw new Error('Un archivo del sistema fue sustituido por un directorio.');
        existed = true;
        await copyFileWithin(appRoot, snapshotRoot, relative);
        if (await hashFile(path.join(appRoot, relative)) !== await hashFile(path.join(snapshotRoot, relative))) {
          throw new Error('La copia de recuperación no coincide con el archivo original.');
        }
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      snapshot.push({ file: relative, existed });
    }
    await fs.writeFile(path.join(backupRoot, 'manifest.json'), JSON.stringify({
      previousCommit: prepared.previousCommit, targetCommit, files: snapshot, databaseBackup,
    }, null, 2), { flag: 'wx', mode: 0o600 });
    await progress('installing', 'Instalando la versión nueva y conservando los datos locales.', 70);
    installationStarted = true;
    const nextFiles = new Set(allFiles);
    for (const relative of previousManaged) {
      if (!nextFiles.has(relative)) await fs.rm(path.join(appRoot, relative), { force: true });
    }
    for (const relative of allFiles) await copyFileWithin(stagePath, appRoot, relative);
    for (const relative of ['node_modules', 'frontend/node_modules']) {
      const active = path.join(appRoot, relative);
      const saved = path.join(backupRoot, relative.replace('/', '-'));
      const next = path.join(stagePath, relative);
      await assertNoLinks(appRoot, relative);
      await assertNoLinks(stagePath, relative);
      const move = { active, saved, next, oldMoved: false, newMoved: false };
      dependencyMoves.push(move);
      try { await fs.rename(active, saved); move.oldMoved = true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await fs.rename(next, active);
      move.newMoved = true;
    }
    if (prepared.git) {
      const previous = prepared.previousCommit;
      if (!/^[a-f0-9]{40}$/i.test(previous || '')) throw new Error('La revisión instalada de Git no es verificable.');
      await git(['update-ref', 'HEAD', targetCommit, previous]);
      gitHeadChanged = true;
      await git(['read-tree', targetCommit]);
    }
    await progress('restarting', 'Iniciando el sistema actualizado.', 85);
    await pm2(['restart', path.join(appRoot, 'ecosystem.config.js'), '--update-env']);
    serviceStopped = false;
    await progress('verifying', 'Verificando la conexión a la base y la interfaz.', 95);
    const port = Number(options.healthPort || prepared.healthPort || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('El puerto de verificación no es válido.');
    await probe({ port });
    const markerPath = path.join(appRoot, 'data/updates/installed.json');
    previousMarker = await storage.readJson(markerPath, null);
    const packageJson = JSON.parse(await fs.readFile(path.join(appRoot, 'package.json'), 'utf8'));
    const hashes = Object.create(null);
    for (const relative of files) {
      await assertNoLinks(appRoot, relative);
      hashes[relative] = await hashFile(path.join(appRoot, relative));
    }
    await storage.writeJsonAtomic(markerPath, {
      commit: targetCommit, version: packageJson.version, files, hashes,
      installedAt: new Date().toISOString(),
    });
    markerWritten = true;
    await patch(jobPath, { state: 'completed', stage: 'complete', progress: 100,
      message: 'El sistema se actualizó correctamente. Ya puedes continuar trabajando.',
      installedCommit: targetCommit, backupPath: backupRoot, finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString() });
    return { state: 'completed', installedCommit: targetCommit, backupPath: backupRoot };
  } catch (error) {
    await fs.appendFile(logPath, `${new Date().toISOString()} ${error.stack || error.message}\n`).catch(() => {});
    let recovered = false;
    let recoveryFailed = false;
    if (serviceStopped || installationStarted) {
      try {
        await progress('rolling-back', 'Recuperando la versión anterior para reanudar el trabajo.', 90);
        if (installationStarted) {
          if (!serviceStopped) {
            await pm2(['stop', pm2Name]);
            serviceStopped = true;
          }
          for (const move of [...dependencyMoves].reverse()) {
            if (move.newMoved) await fs.rename(move.active, move.next);
            if (move.oldMoved) await fs.rename(move.saved, move.active);
          }
          for (const { file, existed } of snapshot) {
            if (existed) await copyFileWithin(snapshotRoot, appRoot, file);
            else await fs.rm(path.join(appRoot, file), { force: true });
          }
          if (gitHeadChanged) {
            await git(['update-ref', 'HEAD', prepared.previousCommit, targetCommit]);
            await git(['read-tree', prepared.previousCommit]);
          }
          if (markerWritten) {
            const markerPath = path.join(appRoot, 'data/updates/installed.json');
            if (previousMarker) await storage.writeJsonAtomic(markerPath, previousMarker);
            else await fs.rm(markerPath, { force: true });
          }
        }
        await pm2(['restart', path.join(appRoot, 'ecosystem.config.js'), '--update-env']);
        await probe({ port: Number(options.healthPort || prepared?.healthPort || 3000) });
        recovered = installationStarted;
      } catch (rollbackError) {
        recoveryFailed = true;
        await fs.appendFile(logPath, `${new Date().toISOString()} RECOVERY ${rollbackError.stack || rollbackError.message}\n`).catch(() => {});
      }
    }
    const state = recovered ? 'rolled-back' : 'failed';
    const migrationBlocked = /estructura de la base de datos/.test(error.message);
    const message = recoveryFailed
      ? 'La actualización se detuvo y el servicio necesita revisión. El respaldo de recuperación está disponible.'
      : recovered
        ? 'La versión nueva no pasó la verificación. Se recuperó la versión anterior y tus datos se conservaron.'
        : migrationBlocked
          ? 'Esta versión incluye cambios en la base de datos y requiere un ensayo de migración antes de instalarse.'
          : 'No se pudo completar la actualización. La versión anterior y tus datos se conservaron.';
    await patch(jobPath, { state, stage: 'complete', message, recoveryRequired: recoveryFailed,
      rollback: recovered ? { restored: true } : null,
      backupPath: databaseBackup ? backupRoot : null, finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString() });
    return { state, message, recoveryRequired: recoveryFailed, backupPath: databaseBackup ? backupRoot : null };
  } finally {
    if (lockPath) await (dependencies.releaseLock || storage.releaseLock)(lockPath, updateId);
  }
}

module.exports = {
  createDatabaseBackup, hashFile, healthcheck, isWithin, listFiles, managedPath,
  migrationFingerprint, normalizeManifest, preparationEnvironment, runCommand, runUpdate,
};
