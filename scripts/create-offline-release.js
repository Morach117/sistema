const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { SOURCE, SHA, isManaged, inspectInstallation, validateManifest } = require('../services/system-update-source');

const repoRoot = path.resolve(__dirname, '..');
const frontendRoot = path.join(repoRoot, 'frontend');
const frontendDist = path.join(frontendRoot, 'dist');
const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const defaultOutputRoot = path.join(repoRoot, 'artifacts', 'offline-release');
const defaultStageName = 'sistema-offline';
const forbiddenRuntimeReferences = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'cdn.jsdelivr.net',
  'unpkg.com'
];

function parseArgs(argv) {
  const options = {
    output: defaultOutputRoot
  };

  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];

    if (current === '--output') {
      options.output = argv[index + 1];
      index += 1;
      continue;
    }

    if (current === '--help' || current === '-h') {
      options.help = true;
      continue;
    }

    throw new Error(`Unknown argument: ${current}`);
  }

  if (!options.output) {
    throw new Error('Missing value for --output');
  }

  return options;
}

function showHelp() {
  process.stdout.write(
    [
      'Usage: node scripts/create-offline-release.js [--output <directory>]',
      '',
      'Creates a staged offline release with the built frontend, lockfiles,',
      'and a dedicated npm cache that can satisfy npm ci --offline for both',
      'the backend and frontend.'
    ].join('\n')
  );
}

function runNpm(args, cwd) {
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe'
  });

  if (result.status !== 0) {
    throw new Error(
      [
        `npm ${args.join(' ')} failed in ${cwd}.`,
        result.stdout?.trim(),
        result.stderr?.trim()
      ].filter(Boolean).join('\n')
    );
  }
}

function ensureBuiltFrontend() {
  if (!fs.existsSync(path.join(frontendDist, 'index.html'))) {
    throw new Error('Missing frontend/dist. Run npm --prefix frontend run build before creating the offline release.');
  }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function copyReleaseTree(sourceRoot, destinationRoot, outputRoot) {
  sourceRoot = path.resolve(sourceRoot);
  destinationRoot = path.resolve(destinationRoot);
  outputRoot = path.resolve(outputRoot);
  if (fs.lstatSync(sourceRoot).isSymbolicLink()) throw new Error('The release source cannot be a symbolic link.');
  const excludedTopLevel = new Set([
    '.git',
    '.codex-remote-attachments',
    'graphify-out',
    '.playwright',
    '.playwright-cli',
    'node_modules',
    'artifacts',
    'backups',
    'logs',
    'data',
    'uploads',
    'csv',
    '.agents',
    '.gemini',
    '.worktrees',
    '.superpowers',
    '.npm-cache'
  ]);
  const excludedSegments = new Set(['.git', 'node_modules', '.agents', '.gemini', '.worktrees', '.superpowers', '.npm-cache', '.npmrc', '.netrc']);

  fs.cpSync(sourceRoot, destinationRoot, {
    recursive: true,
    force: true,
    filter(source) {
      const normalizedSource = path.resolve(source);
      if (fs.lstatSync(normalizedSource).isSymbolicLink()) return false;

      if (normalizedSource === sourceRoot) {
        return true;
      }

      if (isInside(outputRoot, normalizedSource)) {
        return false;
      }

      if (normalizedSource === path.join(sourceRoot, 'frontend', 'node_modules')) {
        return false;
      }

      if (path.dirname(normalizedSource) === path.join(sourceRoot, 'frontend')
        && /^\.(?:ui|design)-review-/.test(path.basename(normalizedSource))) {
        return false;
      }

      const relative = path.relative(sourceRoot, normalizedSource);
      if (!relative) {
        return true;
      }

      const parts = relative.split(path.sep).map((part) => part.toLowerCase());
      const [topLevel] = parts;
      if (excludedTopLevel.has(topLevel) || parts.some((part) => excludedSegments.has(part) || /^\.env(?:\.|$)/.test(part) || /\.env$/.test(part) || part === '.jwt-secret')) return false;
      const portablePath = parts.join('/');
      if (portablePath === 'config/.active_port') return false;
      // The updater builds its own frontend; the initial offline package must also carry the ready-to-use build.
      return portablePath === 'frontend/dist' || portablePath.startsWith('frontend/dist/') || isManaged(portablePath);
    }
  });
}

function managedStageFiles(stageRoot) {
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('The offline release contains a symbolic link.');
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile()) {
        const relative = path.relative(stageRoot, fullPath).split(path.sep).join('/');
        if (relative !== 'update-manifest.json' && isManaged(relative)) files.push(relative);
      }
    }
  };
  visit(stageRoot);
  return validateManifest(files);
}

async function writeUpdateManifest(sourceRoot, stageRoot) {
  const installation = await inspectInstallation(sourceRoot);
  const files = managedStageFiles(stageRoot);
  const tracked = new Set(installation.files.map((file) => file.toLowerCase()));
  const copied = new Set(files.map((file) => file.toLowerCase()));
  const hasUntrackedCode = installation.git && files.some((file) => !tracked.has(file.toLowerCase()));
  const missingTrackedCode = installation.files.some((file) => !copied.has(file.toLowerCase()));
  const identified = SHA.test(installation.commit) && !installation.dirty && !hasUntrackedCode && !missingTrackedCode && (installation.git || installation.verified === true);
  const hashes = Object.fromEntries(files.map((file) => [file, createHash('sha256').update(fs.readFileSync(path.join(stageRoot, file))).digest('hex')]));
  const manifest = {
    commit: identified ? installation.commit : null,
    files,
    hashes,
    version: installation.version,
    branch: SOURCE.branch,
    ...(identified ? {} : { identificationError: 'Este paquete se generó con cambios locales o sin una versión identificable. Usa una publicación limpia para habilitar las actualizaciones integradas.' })
  };
  fs.writeFileSync(path.join(stageRoot, 'update-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function scanForRuntimeCdns(distRoot) {
  const queue = [distRoot];
  const offenders = [];

  while (queue.length > 0) {
    const current = queue.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(entryPath);
        continue;
      }

      if (!/\.(css|html|js)$/i.test(entry.name)) {
        continue;
      }

      const content = fs.readFileSync(entryPath, 'utf8');
      const match = forbiddenRuntimeReferences.find((reference) => content.includes(reference));
      if (match) {
        offenders.push(`${path.relative(distRoot, entryPath)} -> ${match}`);
      }
    }
  }

  if (offenders.length > 0) {
    throw new Error(`Found runtime CDN or remote font references in frontend/dist:\n${offenders.join('\n')}`);
  }
}

function primeOfflineCache(stageRoot, cacheDir) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sistema-offline-cache-'));

  try {
    const backendTemp = path.join(tempRoot, 'backend');
    const frontendTemp = path.join(tempRoot, 'frontend');

    fs.mkdirSync(backendTemp, { recursive: true });
    fs.mkdirSync(frontendTemp, { recursive: true });

    fs.copyFileSync(path.join(stageRoot, 'package.json'), path.join(backendTemp, 'package.json'));
    fs.copyFileSync(path.join(stageRoot, 'package-lock.json'), path.join(backendTemp, 'package-lock.json'));
    fs.copyFileSync(path.join(stageRoot, 'frontend', 'package.json'), path.join(frontendTemp, 'package.json'));
    fs.copyFileSync(path.join(stageRoot, 'frontend', 'package-lock.json'), path.join(frontendTemp, 'package-lock.json'));

    runNpm(['ci', '--cache', cacheDir, '--ignore-scripts', '--no-audit', '--no-fund'], backendTemp);
    runNpm(['ci', '--cache', cacheDir, '--ignore-scripts', '--no-audit', '--no-fund'], frontendTemp);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

function writeInstructions(stageRoot) {
  const instructions = [
    'Offline install commands:',
    'npm ci --offline --cache .npm-cache',
    'npm --prefix frontend ci --offline --cache ../.npm-cache',
    'npm --prefix frontend run build'
  ].join('\n');

  fs.writeFileSync(path.join(stageRoot, 'OFFLINE-INSTALL.txt'), instructions);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    showHelp();
    return;
  }

  ensureBuiltFrontend();
  scanForRuntimeCdns(frontendDist);

  const outputRoot = path.resolve(options.output);
  const stageRoot = path.join(outputRoot, defaultStageName);
  const cacheDir = path.join(stageRoot, '.npm-cache');

  fs.rmSync(stageRoot, { recursive: true, force: true });
  fs.mkdirSync(outputRoot, { recursive: true });

  copyReleaseTree(repoRoot, stageRoot, outputRoot);
  await writeUpdateManifest(repoRoot, stageRoot);
  fs.mkdirSync(cacheDir, { recursive: true });

  primeOfflineCache(stageRoot, cacheDir);
  writeInstructions(stageRoot);

  process.stdout.write(`${stageRoot}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { copyReleaseTree, managedStageFiles, writeUpdateManifest };
