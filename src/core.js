const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createBackup } = require('./safety');

const TARGET_VPK_DIRECTORY = 'scripts/npc/';

function getDotaPaths(steamRoot) {
  const root = normalizePreferencePath(steamRoot);
  const pakDir = path.win32.join(
    root,
    'steamapps',
    'common',
    'dota 2 beta',
    'game',
    'dota'
  );

  return {
    steamRoot: root,
    pakDir,
    pakFile: path.win32.join(pakDir, 'pak01_dir.vpk'),
    backupRoot: path.win32.join(pakDir, '.dota-vpk-editor-backups'),
    targetVpkDirectory: TARGET_VPK_DIRECTORY,
  };
}

function getNpcFolder(workRoot) {
  const normalized = String(workRoot || '').trim().replace(/[\\/]+$/, '');
  if (/^[a-zA-Z]:[\\/]/.test(normalized)) {
    return path.win32.join(normalized, 'scripts', 'npc');
  }
  return path.join(normalized, 'scripts', 'npc');
}

function hasNpcContent(folder) {
  if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    return false;
  }

  const entries = fs.readdirSync(folder, { withFileTypes: true });
  return entries.some((entry) => {
    if (entry.isDirectory()) {
      return true;
    }
    return entry.isFile() && path.extname(entry.name).toLowerCase() === '.txt';
  });
}

function findNpcContentFolder(workRoot) {
  const candidates = [
    getNpcFolder(workRoot),
    path.join(workRoot, 'npc'),
    workRoot,
  ];
  return candidates.find(hasNpcContent) || '';
}

function normalizeVpkPath(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

function normalizePreferencePath(value) {
  const input = String(value || '').trim();
  const root = path.win32.parse(input).root;
  return input.length <= root.length ? input : input.replace(/[\\/]+$/, '');
}

function normalizeUserPreferences(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    steamRoot: normalizePreferencePath(source.steamRoot),
    workRoot: normalizePreferencePath(source.workRoot),
  };
}

function isSubPath(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative));
}

function isEditableNpcTextFile(workRoot, filePath) {
  const absoluteRoot = path.resolve(workRoot);
  const absoluteFile = path.resolve(filePath);
  const detectedNpcRoot = findNpcContentFolder(absoluteRoot);
  const npcRoot = detectedNpcRoot || path.join(absoluteRoot, 'scripts', 'npc');

  return (
    isSubPath(npcRoot, absoluteFile) &&
    path.extname(absoluteFile).toLowerCase() === '.txt'
  );
}

function timestampForBackup(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function parseBackupName(name) {
  const match = /^pak01_backup_(\d{8}_\d{6})(?:_[0-9a-f]{32})?$/.exec(name);
  if (!match || match[0] !== name) {
    return null;
  }
  return { name, timestamp: match[1] };
}

function sortBackupsNewestFirst(backups) {
  return [...backups].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function listPakFiles(pakDir) {
  if (!fs.existsSync(pakDir)) {
    return [];
  }
  return fs
    .readdirSync(pakDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /^pak01(?:_dir|_\d+)?\.vpk$/i.test(name))
    .sort();
}

async function createPakBackup(paths, date = new Date()) {
  const timestamp = timestampForBackup(date);
  const name = `pak01_backup_${timestamp}_${randomUUID().replace(/-/g, '')}`;
  return { name, timestamp, path: await createBackup(paths, name) };
}

module.exports = {
  TARGET_VPK_DIRECTORY,
  createPakBackup,
  findNpcContentFolder,
  getDotaPaths,
  getNpcFolder,
  isEditableNpcTextFile,
  listPakFiles,
  normalizePreferencePath,
  normalizeUserPreferences,
  normalizeVpkPath,
  parseBackupName,
  sortBackupsNewestFirst,
  timestampForBackup,
};
