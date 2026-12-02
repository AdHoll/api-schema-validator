/*
 * electron/preload.js : pont minimal entre l'interface et le stockage sécurisé du processus principal.
 * Seules ces cinq fonctions sont exposées (contextIsolation actif, pas d'accès Node dans la page).
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vivapiSecrets', {
  available: () => ipcRenderer.invoke('secrets:available'),
  get: (key) => ipcRenderer.invoke('secrets:get', key),
  set: (key, value) => ipcRenderer.invoke('secrets:set', key, value),
  remove: (key) => ipcRenderer.invoke('secrets:remove', key),
  all: () => ipcRenderer.invoke('secrets:all'),
});
