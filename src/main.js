const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

const {
  TARGET_VPK_DIRECTORY,
  createPakBackup,
  findNpcContentFolder,
  getDotaPaths,
  getNpcFolder,
  isEditableNpcTextFile,
  listPakFiles,
  normalizeUserPreferences,
  parseBackupName,
  sortBackupsNewestFirst,
} = require('./core');

let mainWindow;
let selectedSteamRoot = '';
let selectedWorkRoot = '';

function preferencesPath() {
  return path.join(app.getPath('userData'), 'preferences.json');
}

async function loadPreferences() {
  try {
    const raw = await fs.readFile(preferencesPath(), 'utf8');
    const preferences = normalizeUserPreferences(JSON.parse(raw));
    selectedSteamRoot = preferences.steamRoot;
    selectedWorkRoot = preferences.workRoot;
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
  await fs.writeFile(preferencesPath(), JSON.stringify(preferences, null, 2));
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

app.whenReady().then(async () => {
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

async function copyDirectory(source, target) {
  await fs.mkdir(target, { recursive: true });
  await fs.cp(source, target, { recursive: true, force: true });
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
  const root = workRoot();
  const files = [];

  async function walk(dir) {
    if (!fsSync.existsSync(dir)) {
      return;
    }
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push({
          name: entry.name,
          fullPath,
          relativePath: path.relative(root, fullPath).replace(/\\/g, '/'),
          editable: isEditableNpcTextFile(root, fullPath),
        });
      }
    }
  }

  await walk(root);
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

async function listBackups(paths) {
  if (!fsSync.existsSync(paths.backupRoot)) {
    return [];
  }
  const entries = await fs.readdir(paths.backupRoot, { withFileTypes: true });
  return sortBackupsNewestFirst(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => parseBackupName(entry.name))
      .filter(Boolean)
  );
}

async function removeCurrentPakFiles(paths) {
  for (const file of listPakFiles(paths.pakDir)) {
    await fs.rm(path.join(paths.pakDir, file), { force: true });
  }
}

ipcMain.handle('state:get', readState);

ipcMain.handle('steam:choose', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择 Steam 文件夹',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return readState();
  }
  selectedSteamRoot = result.filePaths[0];
  await savePreferences();
  return readState();
});

ipcMain.handle('work:choose', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择解压位置',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return readState();
  }
  selectedWorkRoot = result.filePaths[0];
  await fs.mkdir(getNpcFolder(workRoot()), { recursive: true });
  await savePreferences();
  return readState();
});

ipcMain.handle('app:get-info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  preferencesPath: preferencesPath(),
}));

ipcMain.handle('npc:extract', async () => {
  const paths = getDotaPaths(selectedSteamRoot);
  if (!fsSync.existsSync(paths.pakFile)) {
    throw new Error(`找不到 ${paths.pakFile}`);
  }

  await fs.rm(workRoot(), { recursive: true, force: true });
  await fs.mkdir(workRoot(), { recursive: true });
  await runVpkEdit([paths.pakFile, '--extract', TARGET_VPK_DIRECTORY, '--output', workRoot(), '--no-progress']);
  return readState();
});

ipcMain.handle('npc:open-folder', async () => {
  await fs.mkdir(workRoot(), { recursive: true });
  return shell.openPath(findNpcContentFolder(workRoot()) || getNpcFolder(workRoot()));
});

ipcMain.handle('npc:open-notepad', async (_event, filePath) => {
  if (!isEditableNpcTextFile(workRoot(), filePath)) {
    throw new Error('只能用 Notepad 打开 scripts/npc 下面的 .txt 文件。');
  }
  childProcess.spawn('notepad.exe', [filePath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  }).unref();
  return true;
});

ipcMain.handle('npc:save', async () => {
  const paths = getDotaPaths(selectedSteamRoot);
  const npcFolder = findNpcContentFolder(workRoot());
  if (!fsSync.existsSync(npcFolder)) {
    throw new Error('还没有找到解压出来的 scripts/npc 内容，不能写回。');
  }
  await runVpkEdit([
    paths.pakFile,
    '--remove-dir',
    TARGET_VPK_DIRECTORY,
    '--add-dir',
    npcFolder,
    TARGET_VPK_DIRECTORY,
    '--output',
    paths.pakDir,
    '--no-progress',
  ]);
  return readState();
});

ipcMain.handle('backup:create', async () => {
  const paths = getDotaPaths(selectedSteamRoot);
  await createPakBackup(paths);
  return readState();
});

ipcMain.handle('backup:restore', async (_event, backupName) => {
  const paths = getDotaPaths(selectedSteamRoot);
  const parsed = parseBackupName(backupName);
  if (!parsed) {
    throw new Error('备份名称不合法。');
  }
  const backupDir = path.join(paths.backupRoot, parsed.name);
  if (!fsSync.existsSync(backupDir)) {
    throw new Error('备份不存在。');
  }
  await removeCurrentPakFiles(paths);
  await copyDirectory(backupDir, paths.pakDir);
  return readState();
});
