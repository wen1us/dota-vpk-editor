const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

const {
  TARGET_VPK_DIRECTORY,
  createPakBackup,
  getDotaPaths,
  normalizeUserPreferences,
  normalizePreferencePath,
  parseBackupName,
  sortBackupsNewestFirst,
} = require('./core');
const { extractWorkspace, extractionRecord, validateWorkspace, restoreBackup, writeBack, manifestName } = require('./safety');

let mainWindow;
let selectedSteamRoot = '';
let selectedWorkRoot = '';
let activeExtraction = null;
let operationRunning = false;

function exclusive(handler) {
  return async (...args) => {
    if (operationRunning) throw new Error('已有文件操作在进行，请稍后再试。');
    operationRunning = true;
    try { return await handler(...args); }
    finally { operationRunning = false; }
  };
}

function selectedPaths() {
  if (!selectedSteamRoot) throw new Error('请先选择 Steam 根目录。');
  return getDotaPaths(selectedSteamRoot);
}

function preferencesPath() {
  return path.join(app.getPath('userData'), 'preferences.json');
}

async function loadPreferences() {
  try {
    const raw = await fs.readFile(preferencesPath(), 'utf8');
    const data = JSON.parse(raw);
    const preferences = normalizeUserPreferences(data);
    selectedSteamRoot = preferences.steamRoot;
    selectedWorkRoot = preferences.workRoot;
    activeExtraction = data?.activeExtraction ?? null;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.name !== 'SyntaxError') {
      throw error;
    }
  }
}

async function savePreferences() {
  const preferences = normalizeUserPreferences({
    steamRoot: selectedSteamRoot,
    workRoot: selectedWorkRoot,
  });
  await fs.mkdir(path.dirname(preferencesPath()), { recursive: true });
  const temp = `${preferencesPath()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify({ ...preferences, activeExtraction }, null, 2));
    await fs.rename(temp, preferencesPath());
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

function createWindow() {
  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: '#f5f7fb',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  await loadPreferences();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

function defaultWorkRoot() {
  return path.join(app.getPath('documents'), 'DotaVpkEditor', 'work');
}

function workRoot() {
  return selectedWorkRoot || defaultWorkRoot();
}

function getVpkEditCliPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'tools', 'vpkedit', 'vpkeditcli.exe'),
    path.join(app.getAppPath(), 'tools', 'vpkedit', 'vpkeditcli.exe'),
    path.join(app.getAppPath(), '..', 'tools', 'vpkedit', 'vpkeditcli.exe'),
  ];
  return candidates.find((candidate) => candidate && fsSync.existsSync(candidate)) || '';
}

function runVpkEdit(args) {
  const cliPath = getVpkEditCliPath();
  if (!cliPath) {
    throw new Error(
      '找不到 vpkeditcli.exe。请先运行 scripts\\Build-VPKEditCli.ps1，或把 vpkeditcli.exe 放到 tools\\vpkedit\\vpkeditcli.exe。'
    );
  }

  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(cliPath, args, {
      windowsHide: true,
      cwd: path.dirname(cliPath),
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error((stderr || stdout || `VPKEdit exited with ${code}`).trim()));
      }
    });
  });
}

function unpackNpc(pakFile, output) {
  return runVpkEdit([pakFile, '--extract', TARGET_VPK_DIRECTORY, '--output', output, '--no-progress']);
}

async function readState() {
  if (!selectedSteamRoot) {
    return {
      steamRoot: '',
      cliReady: !!getVpkEditCliPath(),
      workRoot: workRoot(),
      paths: null,
      files: [],
      backups: [],
    };
  }

  const paths = getDotaPaths(selectedSteamRoot);
  return {
    steamRoot: selectedSteamRoot,
    cliReady: !!getVpkEditCliPath(),
    workRoot: workRoot(),
    paths,
    files: await listWorkFiles(),
    backups: await listBackups(paths),
  };
}

async function listWorkFiles() {
  const session = await validateWorkspace(workRoot(), activeExtraction).catch(() => null);
  if (!session) return [];
  return session.files.map((name) => ({
    name: path.basename(name),
    fullPath: path.join(session.npcFolder, name),
    relativePath: `scripts/npc/${name.split(path.sep).join('/')}`,
    editable: path.extname(name).toLowerCase() === '.txt',
  }));
}

async function listBackups(paths) {
  if (!fsSync.existsSync(paths.backupRoot)) return [];
  const entries = await fs.readdir(paths.backupRoot, { withFileTypes: true });
  const backups = entries.filter((entry) => entry.isDirectory()).map((entry) => parseBackupName(entry.name)).filter(Boolean);
  for (const backup of backups) {
    const manifest = await fs.lstat(path.join(paths.backupRoot, backup.name, manifestName)).catch(() => null);
    backup.restorable = Boolean(manifest?.isFile());
  }
  return sortBackupsNewestFirst(backups);
}

ipcMain.handle('state:get', readState);

ipcMain.handle('steam:choose', exclusive(async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择 Steam 文件夹',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return readState();
  }
  const root = normalizePreferencePath(result.filePaths[0]);
  if (selectedSteamRoot !== root) activeExtraction = null;
  selectedSteamRoot = root;
  await savePreferences();
  return readState();
}));

ipcMain.handle('work:choose', exclusive(async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择解压位置',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return readState();
  }
  const root = normalizePreferencePath(result.filePaths[0]);
  if (selectedWorkRoot !== root) activeExtraction = null;
  selectedWorkRoot = root;
  await savePreferences();
  return readState();
}));

ipcMain.handle('app:get-info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  preferencesPath: preferencesPath(),
}));

ipcMain.handle('npc:extract', exclusive(async () => {
  const paths = selectedPaths();
  await fs.access(paths.pakFile);
  const root = workRoot();
  const previous = activeExtraction;
  const extraction = await extractWorkspace(root, (output) => unpackNpc(paths.pakFile, output));
  activeExtraction = extractionRecord(root, extraction);
  try { await savePreferences(); }
  catch (error) { activeExtraction = previous; throw error; }
  return readState();
}));

ipcMain.handle('npc:open-folder', exclusive(async () => {
  const root = workRoot();
  const session = await validateWorkspace(root, activeExtraction).catch(() => null);
  await fs.mkdir(root, { recursive: true });
  const error = await shell.openPath(session?.npcFolder ?? root);
  if (error) throw new Error(error);
}));

ipcMain.handle('npc:open-notepad', exclusive(async (_event, filePath) => {
  const session = await validateWorkspace(workRoot(), activeExtraction);
  if (typeof filePath !== 'string' || path.extname(filePath).toLowerCase() !== '.txt' ||
      !session.files.some((file) => path.join(session.npcFolder, file) === filePath)) {
    throw new Error('只能用 Notepad 打开当前解压目录里的 .txt 文件。');
  }
  await new Promise((resolve, reject) => {
    const child = childProcess.spawn('notepad.exe', [filePath], {
      detached: true, stdio: 'ignore', windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  return true;
}));

ipcMain.handle('npc:save', exclusive(async () => {
  await writeBack(selectedPaths(), workRoot(), activeExtraction, {
    extract: unpackNpc,
    repack: (pakFile, npcFolder, output) => runVpkEdit([
      pakFile, '--remove-dir', TARGET_VPK_DIRECTORY,
      '--add-dir', npcFolder, TARGET_VPK_DIRECTORY, '--output', output, '--no-progress',
    ]),
  });
  return readState();
}));

ipcMain.handle('backup:create', exclusive(async () => {
  await createPakBackup(selectedPaths());
  return readState();
}));

ipcMain.handle('backup:restore', exclusive(async (_event, backupName) => {
  const paths = selectedPaths();
  const parsed = typeof backupName === 'string' && parseBackupName(backupName);
  if (!parsed) throw new Error('备份名称不合法。');
  await restoreBackup(paths, path.join(paths.backupRoot, parsed.name));
  return readState();
}));
