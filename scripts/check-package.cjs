'use strict';
/** electron check-package.cjs <app.asar>: loads every runtime dependency from the finished package. */
const { app } = require('electron');
const path = require('node:path');
let bad = 0;
const asar = path.resolve(process.argv[2]);
for (const name of Object.keys(require(path.join(asar, 'package.json')).dependencies)) {
  try { require(path.join(asar, 'node_modules', name)); } catch (error) { bad++; console.error('Missing from package:', name, error.message.split('\n')[0]); }
}
app.exit(bad ? 1 : 0);
