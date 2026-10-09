const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { copyReleaseTree, writeUpdateManifest } = require('../../scripts/create-offline-release');
const { inspectInstallation } = require('../../services/system-update-source');

const repoRoot = path.resolve(__dirname, '..', '..');
const frontendRoot = path.join(repoRoot, 'frontend');
const releaseScript = path.join(repoRoot, 'scripts', 'create-offline-release.js');
const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    ...options
  });

  return {
    ...result,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? ''
  };
}

function runNpm(args, options = {}) {
  return runCommand(process.execPath, [npmCli, ...args], options);
}

function findEvolucionChunk(distDir) {
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) {
    return null;
  }

  return fs.readdirSync(assetsDir).find((entry) => /^EvolucionPrecios-.*\.js$/.test(entry)) ?? null;
}

test('frontend build resolves recharts compat helpers and emits the Evolucion chunk', () => {
  const result = runNpm(['--prefix', 'frontend', 'run', 'build']);

  assert.equal(
    result.status,
    0,
    `Expected frontend build to succeed.\nERROR:\n${result.error?.stack ?? 'none'}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`
  );

  const distDir = path.join(frontendRoot, 'dist');
  const chunkName = findEvolucionChunk(distDir);

  assert.ok(chunkName, 'Expected frontend build to emit an EvolucionPrecios chunk.');
  assert.ok(
    fs.existsSync(path.join(distDir, 'index.html')),
    'Expected frontend build to emit index.html.'
  );
});

test('offline release packages build output, lockfiles, and npm cache for offline installs', () => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-release-'));

  const scriptResult = runCommand('node', [releaseScript, '--output', outputDir]);

  assert.equal(
    scriptResult.status,
    0,
    `Expected offline release generator to succeed.\nSTDOUT:\n${scriptResult.stdout}\nSTDERR:\n${scriptResult.stderr}`
  );

  const stagedRoot = path.join(outputDir, 'sistema-offline');
  const cacheDir = path.join(stagedRoot, '.npm-cache');

  assert.ok(fs.existsSync(path.join(stagedRoot, 'package.json')), 'Expected backend package.json in offline release.');
  assert.ok(fs.existsSync(path.join(stagedRoot, 'package-lock.json')), 'Expected backend package-lock.json in offline release.');
  assert.ok(fs.existsSync(path.join(stagedRoot, 'frontend', 'package.json')), 'Expected frontend package.json in offline release.');
  assert.ok(fs.existsSync(path.join(stagedRoot, 'frontend', 'package-lock.json')), 'Expected frontend package-lock.json in offline release.');
  assert.ok(fs.existsSync(path.join(stagedRoot, 'frontend', 'dist', 'index.html')), 'Expected built frontend in offline release.');
  assert.ok(findEvolucionChunk(path.join(stagedRoot, 'frontend', 'dist')), 'Expected EvolucionPrecios chunk in offline release.');
  assert.ok(fs.existsSync(cacheDir), 'Expected npm cache directory in offline release.');
  const updateManifest = JSON.parse(fs.readFileSync(path.join(stagedRoot, 'update-manifest.json'), 'utf8'));
  assert.ok(updateManifest.files.includes('server.js'), 'Expected the release to inventory application code for integrated updates.');
  assert.ok(updateManifest.commit === null || /^[a-f0-9]{40}$/.test(updateManifest.commit), 'Only an identified source version may carry a commit.');
  assert.equal(updateManifest.hashes['server.js'], createHash('sha256').update(fs.readFileSync(path.join(stagedRoot, 'server.js'))).digest('hex'));
  for (const localPath of ['.env', 'data', 'uploads', 'csv', '.agents', '.gemini', '.worktrees', '.superpowers', 'config/.active_port']) {
    assert.ok(!fs.existsSync(path.join(stagedRoot, localPath)), `Expected local-only path ${localPath} to stay out of the release.`);
  }

  const backendInstall = runNpm(['ci', '--offline', '--cache', cacheDir], {
    cwd: stagedRoot
  });

  assert.equal(
    backendInstall.status,
    0,
    `Expected backend offline npm ci to succeed.\nERROR:\n${backendInstall.error?.stack ?? 'none'}\nSTDOUT:\n${backendInstall.stdout}\nSTDERR:\n${backendInstall.stderr}`
  );

  const frontendInstall = runNpm(['ci', '--offline', '--cache', cacheDir], {
    cwd: path.join(stagedRoot, 'frontend')
  });

  assert.equal(
    frontendInstall.status,
    0,
    `Expected frontend offline npm ci to succeed.\nERROR:\n${frontendInstall.error?.stack ?? 'none'}\nSTDOUT:\n${frontendInstall.stdout}\nSTDERR:\n${frontendInstall.stderr}`
  );
});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-manifest-test-'));
  t.after(() => {
    const relative = path.relative(os.tmpdir(), root);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Fixture cleanup must remain within the temporary directory.');
    fs.rmSync(root, { recursive: true, force: true });
  });
  const source = path.join(root, 'source');
  const output = path.join(root, 'output');
  const stage = path.join(output, 'sistema-offline');
  fs.mkdirSync(source, { recursive: true });
  return { root, source, output, stage };
}

function writeFile(root, file, value = 'fixture') {
  const destination = path.join(root, file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, value);
}

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, `Git fixture failed: ${result.stderr}`);
  return result.stdout.trim();
}

function cleanRepository(root) {
  writeFile(root, '.gitignore', 'frontend/dist/\nnode_modules/\n.env*\n');
  writeFile(root, 'package.json', JSON.stringify({ name: 'offline-fixture', version: '4.5.6' }));
  writeFile(root, 'server.js', 'module.exports = "release";\n');
  writeFile(root, 'frontend/src/App.jsx', 'export default function App() { return null }\n');
  writeFile(root, 'frontend/dist/index.html', '<html>Built frontend</html>');
  git(root, ['init', '--initial-branch=main']);
  git(root, ['config', 'core.autocrlf', 'false']);
  git(root, ['add', '.']);
  git(root, ['-c', 'user.name=Offline Release Tests', '-c', 'user.email=tests@example.invalid', 'commit', '-m', 'Clean source fixture']);
  return git(root, ['rev-parse', 'HEAD']);
}

test('release copy keeps application code and built frontend while excluding local runtime, credentials, caches and links', (t) => {
  const { root, source, output, stage } = fixture(t);
  const excluded = [
    '.env', '.env.production', 'supplier.env', '.npmrc', '.netrc',
    'frontend/.env.development', 'config/.active_port',
    'data/private.json', 'uploads/receipt.pdf', 'csv/products.csv',
    '.agents/SKILL.md', '.gemini/context.md', '.worktrees/branch.js', '.superpowers/plan.md',
    '.npm-cache/token', 'node_modules/library.js', 'frontend/node_modules/library.js',
    '.playwright/review.json', '.playwright-cli/output.json', '.git/config',
    'frontend/.ui-review-test/index.html', 'frontend/.design-review-test/index.html'
  ];
  for (const file of excluded) writeFile(source, file, 'local-only');
  writeFile(source, 'server.js', 'application');
  writeFile(source, 'frontend/src/App.jsx', 'application');
  writeFile(source, 'frontend/dist/index.html', 'built frontend');
  writeFile(source, 'config/database-config.js', 'configuration code');
  const outside = path.join(root, 'outside');
  writeFile(outside, 'private.txt', 'linked private data');
  fs.symlinkSync(outside, path.join(source, 'linked-files'), 'junction');

  copyReleaseTree(source, stage, output);

  for (const file of excluded) assert.ok(!fs.existsSync(path.join(stage, file)), `Local-only file copied: ${file}`);
  assert.ok(!fs.existsSync(path.join(stage, 'linked-files')));
  for (const file of ['server.js', 'frontend/src/App.jsx', 'frontend/dist/index.html', 'config/database-config.js']) assert.ok(fs.existsSync(path.join(stage, file)), `Expected application file ${file}`);
});

test('a clean offline release records an exact commit and content hashes without requiring Git on the installed copy', async (t) => {
  const { source, output, stage } = fixture(t);
  const commit = cleanRepository(source);
  copyReleaseTree(source, stage, output);

  const manifest = await writeUpdateManifest(source, stage);
  const installed = await inspectInstallation(stage);

  assert.equal(manifest.commit, commit);
  assert.equal(manifest.version, '4.5.6');
  assert.equal(manifest.branch, 'main');
  assert.ok(!manifest.identificationError);
  assert.ok(manifest.files.includes('server.js'));
  assert.ok(manifest.files.includes('frontend/src/App.jsx'));
  assert.ok(!manifest.files.includes('frontend/dist/index.html'));
  assert.ok(!manifest.files.includes('update-manifest.json'));
  for (const file of manifest.files) assert.equal(manifest.hashes[file], createHash('sha256').update(fs.readFileSync(path.join(stage, file))).digest('hex'));
  assert.equal(installed.commit, commit);
  assert.equal(installed.git, false);
  assert.equal(installed.verified, true);
  assert.equal(installed.dirty, false);
  assert.deepEqual(installed.files, manifest.files);

  writeFile(stage, 'server.js', 'module.exports = "edited on this PC";\n');
  const edited = await inspectInstallation(stage);
  assert.equal(edited.dirty, true, 'The generated marker must detect code edited after installation.');
});

test('a development package with tracked changes is inventoried but cannot claim to be the clean published version', async (t) => {
  const { source, output, stage } = fixture(t);
  cleanRepository(source);
  writeFile(source, 'server.js', 'module.exports = "local change";\n');
  copyReleaseTree(source, stage, output);
  const manifest = await writeUpdateManifest(source, stage);

  assert.equal(manifest.commit, null);
  assert.match(manifest.identificationError, /cambios locales/);
  assert.equal(manifest.hashes['server.js'], createHash('sha256').update('module.exports = "local change";\n').digest('hex'));
});

test('untracked application additions are packaged and hashed without misidentifying the published commit', async (t) => {
  const { source, output, stage } = fixture(t);
  cleanRepository(source);
  writeFile(source, 'services/new-feature.js', 'module.exports = "new feature";\n');
  copyReleaseTree(source, stage, output);
  const manifest = await writeUpdateManifest(source, stage);

  assert.equal(manifest.commit, null);
  assert.ok(manifest.files.includes('services/new-feature.js'));
  assert.equal(manifest.hashes['services/new-feature.js'], createHash('sha256').update('module.exports = "new feature";\n').digest('hex'));
});
