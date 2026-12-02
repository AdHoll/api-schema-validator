/*
 * scripts/make-icon.js : génère build/icon.png (512 px) et build/icon.ico (256 px) à partir de
 * public/favicon.svg. À lancer avec Electron (rendu du SVG par Chromium) : npm run icon
 * Les fichiers générés sont versionnés ; ce script n'est à relancer que si le logo change.
 */
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'build');

// ICO minimal : un seul élément 256x256 dont l'image est un PNG (format accepté depuis Windows Vista).
function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);   // réservé
  header.writeUInt16LE(1, 2);   // type : icône
  header.writeUInt16LE(1, 4);   // nombre d'images
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0);       // largeur 256 (0 = 256)
  entry.writeUInt8(0, 1);       // hauteur 256
  entry.writeUInt8(0, 2);       // palette
  entry.writeUInt8(0, 3);       // réservé
  entry.writeUInt16LE(1, 4);    // plans
  entry.writeUInt16LE(32, 6);   // bits par pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12);   // offset de l'image
  return Buffer.concat([header, entry, png]);
}

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(root, 'public', 'favicon.svg'), 'utf8');
  const render = async (size) => {
    const win = new BrowserWindow({ width: size, height: size, show: false, frame: false, transparent: true, useContentSize: true, paintWhenInitiallyHidden: true });
    const html = `<html><head><meta charset="utf-8"></head><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${svg.replace('<svg ', `<svg style="width:${size}px;height:${size}px" `)}</div></body></html>`;
    const tmp = path.join(require('os').tmpdir(), `vivapi-icon-${size}.html`);
    fs.writeFileSync(tmp, html, 'utf8');
    await win.loadFile(tmp);
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage();
    win.destroy();
    const resized = img.getSize().width === size ? img : img.resize({ width: size, height: size, quality: 'best' });
    return resized.toPNG();
  };
  fs.mkdirSync(outDir, { recursive: true });
  // Un seul rendu à 512 px ; la version 256 px (ICO) en est déduite par réduction.
  const png512 = await render(512);
  const { nativeImage } = require('electron');
  const png256 = nativeImage.createFromBuffer(png512).resize({ width: 256, height: 256, quality: 'best' }).toPNG();
  fs.writeFileSync(path.join(outDir, 'icon.png'), png512);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), pngToIco(png256));
  console.log('icônes générées dans', outDir);
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
