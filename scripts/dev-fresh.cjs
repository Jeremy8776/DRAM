#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Starts DRAM as a new user sees it, in an empty data folder of its own. It deletes nothing and stops nothing: the
 * user's own DRAM, agents and settings stay as they are. Run `npm run build:runtime` first.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'dram-fresh-'));
console.log(`[dev-fresh] DRAM keeps the data of this start in ${data}`);
const { ELECTRON_RUN_AS_NODE: _not, ...env } = process.env;
const child = spawn(require('electron'), [path.resolve(__dirname, '..'), '--dev', `--user-data-dir=${data}`], { stdio: 'inherit', env });
child.once('error', (err) => { console.error(`[dev-fresh] DRAM did not start: ${err.message}`); process.exitCode = 1; });
child.once('exit', (code) => { process.exitCode = code ?? 1; });
