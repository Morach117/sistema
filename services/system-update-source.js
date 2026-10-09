'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
const { readJson } = require('./system-update-storage');

const exec = promisify(execFile);
const SOURCE = Object.freeze({ repository: 'Morach117/sistema', branch: 'main' });
const protectedRoots = new Set(['.git', '.agents', '.gemini', '.playwright', '.playwright-cli', '.codex-remote-attachments', '.worktrees', '.superpowers', '.npm-cache', 'graphify-out', 'data', 'uploads', 'backups', 'logs', 'csv', 'node_modules', 'artifacts']);
const SHA = /^[a-f0-9]{40}$/;

function assertSource(source) {
  if (source?.repository !== SOURCE.repository || source?.branch !== SOURCE.branch) {
    throw new Error('El origen de actualizaciones no está autorizado.');
  }
}

function safePath(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || value.startsWith('/') || /[\\\x00-\x1f<>:"|?*]/.test(value)) {
    throw new Error('El paquete contiene una ruta no válida.');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('El paquete contiene una ruta no válida.');
  }
  return value;
}

function isManaged(value) {
  const lower = value.toLowerCase();
  return !protectedRoots.has(lower.split('/')[0]) &&
    !lower.split('/').some((part) => /^\.env(?:\.|$)/.test(part) || ['.jwt-secret', '.npmrc', '.netrc'].includes(part)) &&
    lower !== 'config/.active_port' && !lower.startsWith('frontend/node_modules/') &&
    !lower.startsWith('frontend/dist/') && !/^frontend\/\.(?:ui|design)-review-/.test(lower) &&
    !/(?:^|\/)(?:\.ds_store|thumbs\.db)$/.test(lower) && !/\.(?:log|tmp|env)$/.test(lower);
}

function validateManifest(files) {
  if (!Array.isArray(files) || files.length > 20000) throw new Error('El inventario de archivos no es válido.');
  const seen = new Set();
  return files.map((file) => {
    safePath(file);
    if (!isManaged(file)) throw new Error('El paquete intenta modificar datos locales.');
    const key = file.toLowerCase();
    if (seen.has(key)) throw new Error('El paquete contiene archivos duplicados.');
    seen.add(key);
    return file;
  }).sort();
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});
function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = (value >>> 8) ^ crcTable[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}

function ensureNoLink(root, relative) {
  let current = path.resolve(root);
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('No se permiten enlaces en el paquete.'); }
    catch (error) { if (error.code === 'ENOENT') break; throw error; }
  }
}

// Parse the central directory before writing anything. This avoids shell-based
// extraction and works on hosts without PowerShell 5 or a tar executable.
function extractArchive(buffer, stagePath, { expectedPrefix, limits = {} } = {}) {
  const maxEntries = limits.maxEntries ?? 20000;
  const maxTotalBytes = limits.maxTotalBytes ?? 250 * 1024 * 1024;
  const maxEntryBytes = limits.maxEntryBytes ?? 64 * 1024 * 1024;
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('El archivo de actualización está incompleto.');
  let end = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65557); offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50 && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) { end = offset; break; }
  }
  if (end < 0) throw new Error('El archivo de actualización no es un ZIP válido.');
  const count = buffer.readUInt16LE(end + 10);
  const centralSize = buffer.readUInt32LE(end + 12);
  let cursor = buffer.readUInt32LE(end + 16);
  const centralEnd = cursor + centralSize;
  if (buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6) || buffer.readUInt16LE(end + 8) !== count || count === 65535 || count > maxEntries || centralEnd !== end) {
    throw new Error('El archivo de actualización excede los límites permitidos.');
  }
  const entries = [];
  const names = new Set();
  let total = 0;
  let prefix = expectedPrefix;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > centralEnd || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('El inventario del ZIP está incompleto.');
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const disk = buffer.readUInt16LE(cursor + 34);
    const mode = buffer.readUInt32LE(cursor + 38) >>> 16;
    const offset = buffer.readUInt32LE(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > centralEnd || flags & 1 || ![0, 8].includes(method) || disk || size === 0xffffffff || compressedSize === 0xffffffff || offset === 0xffffffff) throw new Error('El ZIP contiene entradas no admitidas.');
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (name.includes('\ufffd')) throw new Error('El paquete contiene nombres no válidos.');
    const directory = name.endsWith('/');
    safePath(directory ? name.slice(0, -1) : name);
    const parts = name.split('/');
    if (!prefix) prefix = parts[0];
    if (parts[0] !== prefix || parts.length < 2) throw new Error('El ZIP no pertenece a la versión solicitada.');
    const key = name.toLowerCase();
    if (names.has(key)) throw new Error('El paquete contiene nombres duplicados.');
    names.add(key);
    const type = mode & 0xf000;
    if (type && type !== (directory ? 0x4000 : 0x8000)) throw new Error('El paquete contiene un enlace o archivo especial.');
    if (size > maxEntryBytes || (total += size) > maxTotalBytes) throw new Error('El archivo de actualización excede los límites permitidos.');
    if (offset + 30 > cursor || buffer.readUInt32LE(offset) !== 0x04034b50 || buffer.readUInt16LE(offset + 6) !== flags || buffer.readUInt16LE(offset + 8) !== method) throw new Error('La entrada ZIP no es válida.');
    const localNameLength = buffer.readUInt16LE(offset + 26);
    const localExtraLength = buffer.readUInt16LE(offset + 28);
    const localNameEnd = offset + 30 + localNameLength;
    const dataStart = localNameEnd + localExtraLength;
    if (dataStart + compressedSize > buffer.readUInt32LE(end + 16) || buffer.subarray(offset + 30, localNameEnd).toString('utf8') !== name) throw new Error('La entrada ZIP no coincide con su inventario.');
    const relative = parts.slice(1).join('/').replace(/\/$/, '');
    if (!directory && isManaged(relative)) entries.push({ relative, method, crc, size, compressedSize, dataStart });
    cursor = next;
  }
  if (cursor !== centralEnd) throw new Error('El ZIP contiene un inventario inconsistente.');
  const files = validateManifest(entries.map((entry) => entry.relative));
  fs.mkdirSync(stagePath, { recursive: true });
  if (fs.lstatSync(stagePath).isSymbolicLink()) throw new Error('El directorio de preparación no es válido.');
  for (const entry of entries) {
    ensureNoLink(stagePath, entry.relative);
    const compressed = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
    const data = entry.method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: Math.max(1, Math.min(maxEntryBytes, entry.size)) });
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error('El archivo descargado no pasó la comprobación de integridad.');
    const destination = path.join(stagePath, ...entry.relative.split('/'));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, data, { flag: 'wx', mode: 0o644 });
  }
  return files;
}

async function git(appRoot, args) {
  return (await exec('git', ['-C', appRoot, ...args], { windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 })).stdout;
}

async function inspectInstallation(appRoot) {
  const version = readJson(path.join(appRoot, 'package.json'), {}).version || 'Sin identificar';
  if (fs.existsSync(path.join(appRoot, '.git'))) {
    const top = (await git(appRoot, ['rev-parse', '--show-toplevel'])).trim();
    if (fs.realpathSync.native(top).toLowerCase() !== fs.realpathSync.native(appRoot).toLowerCase()) throw new Error('La instalación no coincide con su repositorio.');
    const commit = (await git(appRoot, ['rev-parse', 'HEAD'])).trim();
    const branch = (await git(appRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
    const tracked = (await git(appRoot, ['ls-files', '-z'])).split('\0').filter(Boolean);
    const files = validateManifest(tracked.filter(isManaged));
    const dirty = Boolean((await git(appRoot, ['status', '--porcelain', '--untracked-files=no'])).trim());
    return { commit: SHA.test(commit) ? commit : null, branch, files, dirty, git: true, version };
  }
  const marker = readJson(path.join(appRoot, 'data', 'updates', 'installed.json')) || readJson(path.join(appRoot, 'update-manifest.json'));
  const files = marker?.files ? validateManifest(marker.files) : [];
  const verified = files.length > 0 && files.every((file) => /^[a-f0-9]{64}$/.test(marker?.hashes?.[file] || ''));
  let dirty = false;
  if (verified) {
    for (const file of files) {
      ensureNoLink(appRoot, file);
      try {
        if (!fs.statSync(path.join(appRoot, file)).isFile() || createHash('sha256').update(fs.readFileSync(path.join(appRoot, file))).digest('hex') !== marker.hashes[file]) dirty = true;
      } catch (error) { if (error.code === 'ENOENT') dirty = true; else throw error; }
    }
  }
  return { commit: SHA.test(marker?.commit) ? marker.commit : null, branch: SOURCE.branch, files, dirty, verified, git: false, version };
}

function requestBuffer(url, { maximum = 1024 * 1024, timeoutMs = 30000 } = {}) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !['api.github.com', 'codeload.github.com'].includes(target.hostname) || target.port || target.username || target.password) throw new Error('Destino de descarga no autorizado.');
  return new Promise((resolve, reject) => {
    const request = https.get(target, { headers: { 'User-Agent': 'Papeleria-Yazmin-Updater', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } }, (response) => {
      if (response.statusCode !== 200) { response.resume(); reject(new Error(`GitHub respondió ${response.statusCode}.`)); return; }
      let size = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maximum) { request.destroy(new Error('La descarga excede el tamaño permitido.')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('La descarga agotó el tiempo de espera.')));
    const deadline = setTimeout(() => request.destroy(new Error('La descarga agotó el tiempo de espera.')), timeoutMs);
    request.on('error', reject);
    request.on('close', () => clearTimeout(deadline));
  });
}

async function fetchLatestCommit(source = SOURCE) {
  assertSource(source);
  const data = JSON.parse((await requestBuffer(`https://api.github.com/repos/${SOURCE.repository}/commits/${SOURCE.branch}`)).toString('utf8'));
  if (!SHA.test(data?.sha)) throw new Error('GitHub no devolvió una versión válida.');
  return { commit: data.sha, shortCommit: data.sha.slice(0, 7), subject: String(data.commit?.message || 'Actualización del sistema').split('\n')[0].slice(0, 300), date: data.commit?.committer?.date || null };
}

async function prepareUpdateSource({ appRoot, workspaceRoot, targetCommit, source = SOURCE, updateId, id, onProgress }) {
  assertSource(source);
  if (!SHA.test(targetCommit)) throw new Error('La versión solicitada no es válida.');
  const installation = await inspectInstallation(appRoot);
  if (!installation.commit || !installation.files.length || installation.dirty) throw new Error('La instalación tiene cambios locales o no se pudo identificar.');
  let gitMetadata;
  if (installation.git) {
    const remote = (await git(appRoot, ['remote', 'get-url', 'origin'])).trim();
    if (!/^(?:https:\/\/github\.com\/|git@github\.com:)Morach117\/sistema(?:\.git)?\/?$/i.test(remote)) throw new Error('El repositorio local no corresponde al origen autorizado.');
    await git(appRoot, ['fetch', '--no-tags', 'origin', targetCommit]);
    await git(appRoot, ['merge-base', '--is-ancestor', installation.commit, targetCommit]);
    gitMetadata = { previousCommit: installation.commit, executable: 'git' };
  }
  const updateIdentifier = updateId || id;
  if (!/^[a-f0-9-]{36}$/i.test(updateIdentifier || '')) throw new Error('La operación de actualización no es válida.');
  const stagePath = path.resolve(workspaceRoot, 'staging', updateIdentifier);
  const relation = path.relative(path.resolve(workspaceRoot), stagePath);
  if (relation.startsWith('..') || path.isAbsolute(relation)) throw new Error('El directorio de preparación no es válido.');
  if (fs.existsSync(stagePath)) throw new Error('La actualización ya tiene un directorio de preparación.');
  await onProgress?.({ stage: 'downloading', progress: 10, message: 'Descargando la versión seleccionada.' });
  const archive = await requestBuffer(`https://codeload.github.com/${SOURCE.repository}/zip/${targetCommit}`, { maximum: 80 * 1024 * 1024, timeoutMs: 180000 });
  const files = extractArchive(archive, stagePath, { expectedPrefix: `sistema-${targetCommit}` });
  const previous = new Set(installation.files.map((file) => file.toLowerCase()));
  for (const file of files) {
    ensureNoLink(appRoot, file);
    if (!previous.has(file.toLowerCase()) && fs.existsSync(path.join(appRoot, file))) throw new Error('La versión nueva coincide con un archivo local sin registrar.');
  }
  return { stagePath, files, previousFiles: installation.files, previousCommit: installation.commit, git: gitMetadata };
}

module.exports = { SOURCE, SHA, isManaged, validateManifest, extractArchive, inspectInstallation, fetchLatestCommit, prepareUpdateSource };
