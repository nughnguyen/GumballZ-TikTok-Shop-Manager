'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('shopManager', {
  getSnapshot: () => ipcRenderer.invoke('snapshot:get'),
  saveSettings: values => ipcRenderer.invoke('settings:save', values),
  connectCreator: () => ipcRenderer.invoke('creator:connect'),
  disconnectCreator: id => ipcRenderer.invoke('creator:disconnect', id),
  listProducts: id => ipcRenderer.invoke('products:list', id),
  pickVideos: () => ipcRenderer.invoke('files:pick'),
  addJobs: jobs => ipcRenderer.invoke('jobs:add', jobs),
  importCsv: () => ipcRenderer.invoke('import:csv'),
  getCsvTemplate: () => ipcRenderer.invoke('import:csvTemplate'),
  cancelJob: id => ipcRenderer.invoke('jobs:cancel', id),
  connectivity: () => ipcRenderer.invoke('app:connectivity'),
  onDataChanged: callback => ipcRenderer.on('data:changed', (_event, data) => callback(data)),
  getMachineId: () => ipcRenderer.invoke('license:machine-id'),
  getPurchaseCode: () => ipcRenderer.invoke('license:purchase-code'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  onUpdateAvailable: callback => ipcRenderer.on('update:available', (_event, data) => callback(data)),
  respondUpdate: choice => ipcRenderer.invoke('update:respond', choice),
  onUpdateProgress: callback => ipcRenderer.on('update:progress', (_event, data) => callback(data)),
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicense: key => ipcRenderer.invoke('license:activate', key),
  copyMachineId: value => ipcRenderer.invoke('license:copy-machine-id', value),
  openExternal: url => ipcRenderer.invoke('external:open', url)
});
