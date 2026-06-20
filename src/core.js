const fs = require('node:fs');
const path = require('node:path');

const TARGET_VPK_DIRECTORY = 'scripts/npc/';

function getDotaPaths(steamRoot) {
  const root = String(steamRoot || '').trim().replace(/[\\/]+$/, '');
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
  return String(value || '').trim().replace(/[\\/]+$/, '');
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
  const match = /^pak01_backup_(\d{8}_\d{6})$/.exec(name);
  if (!match) {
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
  const backupName = `pak01_backup_${timestampForBackup(date)}`;
  const backupDir = path.join(paths.backupRoot, backupName);
  await fs.promises.mkdir(backupDir, { recursive: true });

  const pakFiles = listPakFiles(paths.pakDir);
  if (pakFiles.length === 0) {
    throw new Error('没有找到 pak01*.vpk，不能创建备份。');
  }

  for (const file of pakFiles) {
    await fs.promises.copyFile(path.join(paths.pakDir, file), path.join(backupDir, file));
  }
  return { name: backupName, timestamp: backupName.replace('pak01_backup_', ''), path: backupDir };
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
