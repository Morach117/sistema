'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

async function backupDatabase(appRoot, backupDir) {
  const resolvedRoot = path.resolve(appRoot);
  const { isWithin, hashFile } = require('../services/update-runner');
  if (!path.isAbsolute(appRoot) || !path.isAbsolute(backupDir) ||
      isWithin(resolvedRoot, backupDir) || resolvedRoot === path.resolve(backupDir)) {
    throw new Error('El respaldo debe guardarse fuera de la instalación.');
  }
  const dotenv = require(path.join(resolvedRoot, 'node_modules/dotenv'));
  // Production identity is resolved from this installation, not overrides left
  // in the updater process's environment by another maintenance session.
  for (const key of ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME']) delete process.env[key];
  const loaded = dotenv.config({ path: path.join(resolvedRoot, '.env'), override: true });
  if (loaded.error) throw new Error('No se pudo leer la configuración local del respaldo.');
  const { loadDatabaseConfig, readActiveDatabasePort } = require(path.join(resolvedRoot, 'config/database-config'));
  const { createBackup } = require(path.join(resolvedRoot, 'backup_bd'));
  const config = loadDatabaseConfig(process.env, {
    defaultPort: readActiveDatabasePort({ activePortPath: path.join(resolvedRoot, 'config/.active_port') }),
  });
  const original = await createBackup({ config, backupDir: path.join(resolvedRoot, 'backups') });
  await fs.mkdir(backupDir, { recursive: true });
  const copied = path.join(backupDir, path.basename(original.filePath));
  await fs.copyFile(original.filePath, copied);
  const sha256 = await hashFile(original.filePath);
  if (await hashFile(copied) !== sha256) throw new Error('La copia externa del respaldo no coincide.');
  const stat = await fs.stat(copied);
  if (!stat.isFile() || stat.size < 1) throw new Error('La copia externa del respaldo está vacía.');
  return { filePath: copied, size: stat.size, sha256 };
}

async function main(args = process.argv.slice(2)) {
  if (args[0] === '--backup') {
    if (args.length !== 3) throw new Error('Configuración incompleta para el respaldo.');
    console.log(JSON.stringify(await backupDatabase(args[1], args[2])));
    return;
  }
  if (args.length !== 1 || !path.isAbsolute(args[0])) throw new Error('Se requiere el archivo local del trabajo de actualización.');
  const jobPath = args[0];
  const storage = require('../services/system-update-storage');
  const job = await storage.readJson(jobPath, null);
  if (!job?.config || !job.id || job.state !== 'queued') throw new Error('El trabajo de actualización no está disponible.');
  const { runUpdate } = require('../services/update-runner');
  try {
    await runUpdate({ ...job.config, jobPath, updateId: job.id }, { storage, workerPath: __filename });
  } catch (error) {
    await storage.updateJob(jobPath, {
      state: 'failed', stage: 'complete',
      message: 'No se pudo iniciar la actualización. La instalación y sus datos se conservaron.',
      finishedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    if (job.config.lockPath) await storage.releaseLock(job.config.lockPath, job.id);
    throw error;
  }
}

if (require.main === module) {
  main().catch((error) => {
    // Detailed output is captured in the private worker log by its launcher.
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { backupDatabase, main };
