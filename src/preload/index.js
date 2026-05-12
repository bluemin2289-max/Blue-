const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('archiveAPI', {
  openArchiveDialog: () => ipcRenderer.invoke('archive:open-dialog'),
  handleDrop: (paths) => ipcRenderer.invoke('archive:handle-drop', paths),
  refreshList: () => ipcRenderer.invoke('archive:refresh-list'),
  selectOutputDir: () => ipcRenderer.invoke('archive:select-output-dir'),
  extractArchive: (payload) => ipcRenderer.invoke('archive:extract', payload),
  openEntry: (payload) => ipcRenderer.invoke('archive:open-entry', payload),
  selectInputs: () => ipcRenderer.invoke('archive:select-inputs'),
  createZip: (payload) => ipcRenderer.invoke('archive:create-zip', payload),
  installUpdate: () => ipcRenderer.invoke('update:install'),

  onProgress: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('archive:progress', listener);
    return () => ipcRenderer.removeListener('archive:progress', listener);
  },

  onResult: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('archive:result', listener);
    return () => ipcRenderer.removeListener('archive:result', listener);
  },

  onUpdateAvailable: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, version) => callback(version);
    ipcRenderer.on('update:available', listener);
    return () => ipcRenderer.removeListener('update:available', listener);
  },

  onUpdateDownloaded: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, version) => callback(version);
    ipcRenderer.on('update:downloaded', listener);
    return () => ipcRenderer.removeListener('update:downloaded', listener);
  },
});
