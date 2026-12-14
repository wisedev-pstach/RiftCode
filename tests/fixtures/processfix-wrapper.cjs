const {spawn} = require('node:child_process');
const fs = require('node:fs');
const [mode, log, role = 'wrapper'] = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify({pid: process.pid, role}) + '\n');
if (role === 'wrapper') {
  const child = spawn(process.execPath, [__filename, mode, log, 'descendant'], {stdio: 'inherit'});
  // npx-like parent stays until the worker is reaped, including during TERM.
  process.on('SIGTERM', () => {});
  child.on('exit', () => process.exit(0));
} else {
  process.on('SIGTERM', () => {});
  if (mode === 'mcp') require('./remote-mcp-stdio.cjs');
  if (mode === 'overflow') process.stderr.write('x'.repeat(70000));
}
setInterval(() => {}, 1000);
