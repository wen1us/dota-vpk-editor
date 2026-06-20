const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dotaVpk', {
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
  getState: () => ipcRenderer.invoke('state:get'),
  chooseSteam: () => ipcRenderer.invoke('steam:choose'),
  chooseWorkRoot: () => ipcRenderer.invoke('work:choose'),
  extractNpc: () => ipcRenderer.invoke('npc:extract'),
  openNpcFolder: () => ipcRenderer.invoke('npc:open-folder'),
  openNotepad: (filePath) => ipcRenderer.invoke('npc:open-notepad', filePath),
  saveToPak: () => ipcRenderer.invoke('npc:save'),
  createBackup: () => ipcRenderer.invoke('backup:create'),
  restoreBackup: (backupName) => ipcRenderer.invoke('backup:restore', backupName),
});
