'use strict';
/** Renders src/assets/icon.svg to icon.ico and tray.png. Run: npx electron scripts/make-icons.cjs */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assets = path.join(__dirname, '..', 'src', 'assets');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const svg = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(assets, 'icon.svg')).toString('base64');
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const png = async size => Buffer.from(await win.webContents.executeJavaScript(`new Promise(done => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${size}; c.getContext('2d').drawImage(i, 0, 0, ${size}, ${size}); done(c.toDataURL('image/png').split(',')[1]); }; i.src = ${JSON.stringify(svg)}; })`), 'base64');
  const sizes = [16, 24, 32, 48, 64, 128, 256], images = [];
  for (const size of sizes) images.push(await png(size));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head[at] = head[at + 1] = size % 256;
    head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(images[i].length, at + 8); head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  fs.writeFileSync(path.join(assets, 'icon.ico'), Buffer.concat([head, ...images]));
  fs.writeFileSync(path.join(assets, 'tray.png'), images[2]);
  app.quit();
});
