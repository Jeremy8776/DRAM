#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Keeps docs/ETHOS.md rule 2 true: the interface must not name a backend.
 * Old mentions are counted in MAX_MENTIONS. The number may only go down.
 */
const fs = require('fs');
const path = require('path');

// The one left is a program name in the list of what each skill needs.
const MAX_MENTIONS = 1;
const BACKEND_NAMES = /openclaw|hermes|opencode|claude[ -]code|codex cli/gi;
const UI_DIRS = ['src/renderer', 'src/preload', 'resources/renderer'];
const CODE = /\.(ts|js|cjs|mjs|html)$/;

function countMentions(root, dirs = UI_DIRS) {
  const counts = [];
  for (const dir of dirs) {
    for (const entry of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (!CODE.test(entry)) continue;
      const file = path.join(root, dir, entry);
      const count = (fs.readFileSync(file, 'utf8').match(BACKEND_NAMES) || []).length;
      if (count) counts.push({ file: path.relative(root, file).replace(/\\/g, '/'), count });
    }
  }
  return counts.sort((a, b) => b.count - a.count);
}

function main() {
  const counts = countMentions(path.resolve(__dirname, '..'));
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  console.log(`[agnostic-check] Backend names in the interface: ${total} (limit ${MAX_MENTIONS})`);
  if (total > MAX_MENTIONS) {
    counts.forEach(({ file, count }) => console.log(`- ${String(count).padStart(3)}  ${file}`));
    console.error('[agnostic-check] FAIL - ask the active backend what it can do instead of naming it. See docs/ETHOS.md.');
    process.exitCode = 1;
  } else if (total < MAX_MENTIONS) {
    console.log(`[agnostic-check] PASS - lower MAX_MENTIONS to ${total} to keep the gain.`);
  } else {
    console.log('[agnostic-check] PASS');
  }
}

if (require.main === module) main();

module.exports = { countMentions };
