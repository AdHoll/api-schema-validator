/*
 * electron/main.js : application de bureau VivAPI Validator.
 *
 * Démarre le serveur Express existant (dist/index.js) dans ce même processus, sur le port local fixe
 * 3417 et l'interface 127.0.0.1, puis l'affiche dans une fenêtre. Aucune ouverture de navigateur.
 *
 * Le port est fixe pour une raison précise : les données de l'interface (cartes, valeurs
 * sauvegardées, profils) sont dans le localStorage, lié à l'adresse http://localhost:PORT.
 * Changer de port ferait « perdre » ces données.
 *
 * Données d'exécution (logs, uploads, api-targets.json) : dossier utilisateur de l'application
 * (%APPDATA%/VivAPI Validator), via la variable VIVAPI_DATA_DIR lue par src/paths.ts.
 *
 * Test automatisé sans écran : VIVAPI_SMOKE_STEPS=<fichier.json> VIVAPI_SMOKE_OUT=<dossier>
 * exécute des étapes dans la page, enregistre des captures d'écran et les erreurs console.
 */
'use strict';

const { app, BrowserWindow, Menu, dialog, shell, safeStorage, ipcMain } = require('electron');
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');

const SMOKE_STEPS = process.env.VIVAPI_SMOKE_STEPS || '';
const SMOKE_OUT = process.env.VIVAPI_SMOKE_OUT || '';
// Test automatisé : jamais le profil ni le port de l'application réellement installée (elle peut
// tourner en même temps). Profil jetable dans le dossier temporaire, port dédié.
if (SMOKE_STEPS) app.setPath('userData', path.join(app.getPath('temp'), 'vivapi-smoke-profile'));
const PORT = Number(process.env.VIVAPI_PORT) || (SMOKE_STEPS ? 3499 : 3417);
const URL_BASE = `http://localhost:${PORT}`;

let mainWindow = null;

// Une seule instance : une 2e exécution ramène simplement la fenêtre existante au premier plan.
if (!SMOKE_STEPS && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(start).catch(fatal);
}

function fatal(err) {
  dialog.showErrorBox('VivAPI Validator', `Démarrage impossible :\n${err && err.message ? err.message : err}`);
  app.exit(1);
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

function waitForServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(`${URL_BASE}/api/version`, (res) => { res.resume(); resolve(); });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('Le serveur local ne répond pas.'));
        else setTimeout(tryOnce, 150);
      });
    };
    tryOnce();
  });
}

// ── Stockage sécurisé des secrets (safeStorage) ─────────────────────
// Les secrets (Client Secret des cibles, mots de passe de compte des scénarios) sont chiffrés par
// le système (Windows : DPAPI, clé liée au compte utilisateur) puis écrits dans secrets.json. Un
// fichier copié sur un autre poste ou lu par un autre utilisateur Windows reste illisible.
// Aucune clé n'est stockée par l'application.
const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json');

function readSecretItems() {
  try {
    const j = JSON.parse(fs.readFileSync(secretsFile(), 'utf8'));
    return j && j.items && typeof j.items === 'object' ? j.items : {};
  } catch { return {}; }
}

function writeSecretItems(items) {
  const file = secretsFile();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, items }, null, 2), 'utf8');
  fs.renameSync(tmp, file);   // écriture atomique : pas de fichier à moitié écrit
}

// Seule la page de l'application peut parler à ces canaux (jamais un autre site, une iframe tierce…).
const trusted = (e) => !!(e.senderFrame && e.senderFrame.url && e.senderFrame.url.startsWith(URL_BASE));
const validKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 600;

function registerSecretHandlers() {
  const canEncrypt = async () => { try { return await safeStorage.isAsyncEncryptionAvailable(); } catch { return false; } };

  // Déchiffre une entrée. Si le système indique que la clé a changé (shouldReEncrypt), l'entrée est
  // rechiffrée avec la nouvelle clé et réécrite.
  async function decryptItem(items, key) {
    const b = items[key];
    if (!b) return null;
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(b, 'base64'));
      if (shouldReEncrypt) {
        try { items[key] = (await safeStorage.encryptStringAsync(result)).toString('base64'); writeSecretItems(items); } catch { /* sans gravité */ }
      }
      return result;
    } catch { return null; }
  }

  ipcMain.handle('secrets:available', async (e) => trusted(e) && (await canEncrypt()));
  ipcMain.handle('secrets:get', async (e, key) => {
    if (!trusted(e) || !validKey(key) || !(await canEncrypt())) return null;
    return decryptItem(readSecretItems(), key);
  });
  ipcMain.handle('secrets:set', async (e, key, value) => {
    if (!trusted(e) || !validKey(key) || typeof value !== 'string' || !(await canEncrypt())) return false;
    const items = readSecretItems();
    items[key] = (await safeStorage.encryptStringAsync(value)).toString('base64');
    writeSecretItems(items);
    return true;
  });
  ipcMain.handle('secrets:remove', (e, key) => {
    if (!trusted(e) || !validKey(key)) return false;
    const items = readSecretItems();
    if (key in items) { delete items[key]; writeSecretItems(items); }
    return true;
  });
  ipcMain.handle('secrets:all', async (e) => {
    if (!trusted(e) || !(await canEncrypt())) return {};
    const items = readSecretItems();
    const out = {};
    for (const k of Object.keys(items)) {
      const v = await decryptItem(items, k);
      if (v !== null) out[k] = v;   // entrée illisible (autre compte, autre poste) : ignorée
    }
    return out;
  });
}

async function start() {
  app.setAppUserModelId('com.vivaticket.vivapi-validator');
  registerSecretHandlers();

  if (!(await isPortFree(PORT))) {
    throw new Error(`Le port ${PORT} est déjà utilisé (une autre instance ou un autre programme).\n`
      + 'Fermez-le puis relancez l\'application, ou définissez VIVAPI_PORT (les données enregistrées sont liées au port).');
  }

  const dataDir = app.getPath('userData');
  process.env.VIVAPI_DATA_DIR = dataDir;
  process.env.PORT = String(PORT);
  process.env.HOST = '127.0.0.1';
  process.env.OPEN_BROWSER = '0';
  require(path.join(__dirname, '..', 'dist', 'index.js'));
  await waitForServer(20000);

  buildMenu(dataDir);
  createWindow();
}

function createWindow() {
  // Test automatisé uniquement : taille de fenêtre imposée (ex. VIVAPI_SMOKE_SIZE=2560x1200).
  const sz = SMOKE_STEPS && /^(\d+)x(\d+)$/.exec(process.env.VIVAPI_SMOKE_SIZE || '');
  mainWindow = new BrowserWindow({
    width: sz ? Number(sz[1]) : 1600,
    height: sz ? Number(sz[2]) : 1000,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    // En test automatisé la fenêtre reste cachée : sans cette option, Chromium suspend animations et
    // transitions, et les captures montrent des états intermédiaires.
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: !SMOKE_STEPS,
    },
  });

  mainWindow.once('ready-to-show', () => { if (!SMOKE_STEPS) mainWindow.show(); });
  mainWindow.on('closed', () => { mainWindow = null; });

  // Les liens externes s'ouvrent dans le navigateur par défaut, jamais dans la fenêtre de l'application.
  const isInternal = (u) => u.startsWith(URL_BASE);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternal(url)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!isInternal(url)) { e.preventDefault(); shell.openExternal(url); }
  });

  mainWindow.loadURL(URL_BASE);
  if (SMOKE_STEPS) runSmoke(mainWindow);
}

function buildMenu(dataDir) {
  const version = app.getVersion();
  const template = [
    {
      label: 'Fichier',
      submenu: [
        { label: 'Ouvrir le dossier des logs', click: () => shell.openPath(path.join(dataDir, 'logs')) },
        { label: 'Ouvrir le dossier de données', click: () => shell.openPath(dataDir) },
        { type: 'separator' },
        { role: 'quit', label: 'Quitter' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { role: 'reload', label: 'Recharger' },
        { role: 'forceReload', label: 'Recharger (sans cache)' },
        { role: 'toggleDevTools', label: 'Outils de développement' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Zoom normal' },
        { role: 'zoomIn', label: 'Zoom +' },
        { role: 'zoomOut', label: 'Zoom -' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    {
      label: 'Aide',
      submenu: [{
        label: 'À propos',
        click: () => dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'VivAPI Validator',
          message: `VivAPI Validator ${version}`,
          detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}\n\nDonnées : ${dataDir}`,
        }),
      }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ── Test automatisé (sans écran) ────────────────────────────────────
async function runSmoke(win) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = SMOKE_OUT || path.join(app.getPath('temp'), 'vivapi-smoke');
  fs.mkdirSync(out, { recursive: true });
  const report = { console: [], steps: [] };
  win.webContents.on('console-message', (e) => {
    // level : 0 verbose, 1 info, 2 warning, 3 error
    const level = e.level !== undefined ? e.level : 0;
    if (level === 'error' || level === 'warning' || level >= 2) report.console.push({ level, message: e.message, line: e.lineNumber, source: (e.sourceId || '').split('/').pop() });
  });
  win.webContents.on('render-process-gone', (_e, d) => report.console.push({ level: 'fatal', message: 'render-process-gone ' + d.reason }));

  try {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    await sleep(1500);
    const steps = JSON.parse(fs.readFileSync(SMOKE_STEPS, 'utf8').replace(/^[^[{]+/, ''));   // ignore un éventuel BOM
    const save = () => fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`délai dépassé (${ms} ms)`)), ms))]);
    for (const [i, step] of steps.entries()) {
      const rec = { i, js: step.js ? step.js.slice(0, 80) : '', shot: step.shot || '' };
      report.steps.push(rec);
      try {
        if (step.js) rec.result = await withTimeout(win.webContents.executeJavaScript(step.js, true), 15000);
        // Vrais événements souris (pas des événements DOM simulés) : clic, ou glisser-déposer.
        const center = async (sel) => withTimeout(win.webContents.executeJavaScript(
          `(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.left+b.width/2), y:Math.round(b.top+b.height/2)};})()`, true), 5000);
        if (step.clickSelector) {
          const c = await center(step.clickSelector);
          rec.click = c;
          if (c) {
            win.webContents.sendInputEvent({ type: 'mouseMove', x: c.x, y: c.y });
            win.webContents.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
            win.webContents.sendInputEvent({ type: 'mouseUp', x: c.x, y: c.y, button: 'left', clickCount: 1 });
          }
        }
        if (step.dragSelector) {
          const c = await center(step.dragSelector);
          rec.drag = c;
          if (c) {
            const dx = (step.dragBy && step.dragBy[0]) || 0; const dy = (step.dragBy && step.dragBy[1]) || 0;
            win.webContents.sendInputEvent({ type: 'mouseMove', x: c.x, y: c.y });
            win.webContents.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
            for (let s = 1; s <= 10; s++) {
              win.webContents.sendInputEvent({ type: 'mouseMove', x: c.x + Math.round((dx * s) / 10), y: c.y + Math.round((dy * s) / 10), button: 'left' });
              await sleep(30);
            }
            win.webContents.sendInputEvent({ type: 'mouseUp', x: c.x + dx, y: c.y + dy, button: 'left', clickCount: 1 });
          }
        }
      } catch (err) { rec.error = String(err && err.message ? err.message : err); }
      await sleep(step.wait || 400);
      if (step.shot) {
        try {
          const img = await withTimeout(win.webContents.capturePage(), 10000);
          fs.writeFileSync(path.join(out, `${step.shot}.png`), img.toPNG());
        } catch (err) { rec.shotError = String(err && err.message ? err.message : err); }
      }
      save();   // rapport partiel : conservé même si une étape plante ou bloque la suite
    }
  } catch (err) {
    report.fatal = String(err && err.message ? err.message : err);
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  app.exit(0);
}

app.on('window-all-closed', () => app.quit());
