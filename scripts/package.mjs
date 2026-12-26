/** Builds dist/SteamHourBoost-<version>-Windows-x64.zip. Run on Windows with: npm run package */
import { packager } from '@electron/packager';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import electron from 'electron';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'dist');
const { version, productName } = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
fs.rmSync(out, { recursive: true, force: true });

const [folder] = await packager({
  dir: root, out, name: productName, platform: 'win32', arch: 'x64', overwrite: true, quiet: true,
  icon: path.join(root, 'src/assets/icon.ico'),
  asar: { unpack: '**/*.{node,dll}' },
  // Only what runs on 64-bit Windows is shipped.
  ignore: [/^\/(dist|test|scripts|docs|\.git|\.github)($|\/)/, /^\/(\.gitignore|package-lock\.json|README.*|CHANGELOG\.md)$/,
    /^\/node_modules\/steamworks\.js\/dist\/(linux64|osx)($|\/)/, /^\/node_modules\/koffi\/(vendor|doc)($|\/)/, /\.(lib|map|d\.ts)$/],
  appCopyright: 'Copyright (c) 2026 Tarjoy',
  win32metadata: { CompanyName: 'Tarjoy', FileDescription: productName, ProductName: productName }
});
// A module missing from the package fails silently at run time, so each one is loaded from it here.
execFileSync(electron, [path.join(root, 'scripts/check-package.cjs'), path.join(folder, 'resources', 'app.asar')], { stdio: 'inherit', timeout: 30000 });
await flipFuses(path.join(folder, productName + '.exe'), {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
});
fs.renameSync(path.join(folder, 'LICENSE'), path.join(folder, 'LICENSE.electron.txt'));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(folder, 'LICENSE.txt'));
fs.cpSync(path.join(root, 'licenses'), path.join(folder, 'licenses'), { recursive: true });

const zip = path.join(out, `${productName}-${version}-Windows-x64.zip`), named = path.join(out, productName);
fs.renameSync(folder, named);
execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', out, productName]);
const hash = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
fs.writeFileSync(zip + '.sha256', `${hash}  ${path.basename(zip)}\n`);
console.log(path.basename(zip), (fs.statSync(zip).size / 1048576).toFixed(0) + ' MB', hash);
