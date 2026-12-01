// SPDX-License-Identifier: AGPL-3.0-or-later
// THROWAWAY SPIKE CODE for #1760 (spike S2). Never merged.
//
// Usage: node apps/mobile/tools/spike-s2-run.mjs <device-id> <out.json> [bound-ms]
//
// Spike S2 (#1760) run harness: a LAN listener for row 10, plus the app launched
// with its stdout attached. One foreground process; exits on S2PROBE-DONE or a bound.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const DEVICE = process.argv[2];
const BUNDLE = 'dev.openzigs.onyourleft';
const OUT = process.argv[3];
const BOUND_MS = Number(process.argv[4] ?? 240000);
const lines = [];
const hits = [];

const server = createServer((req, res) => {
  hits.push({ at: new Date().toISOString(), method: req.method, url: req.url, origin: req.headers.origin ?? null });
  res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
  res.end('pong');
});
server.listen(8788, '0.0.0.0');

const child = spawn('xcrun', ['devicectl', 'device', 'process', 'launch', '--console', '--terminate-existing', '--device', DEVICE, BUNDLE]);
let buffer = '';
const finish = (why) => {
  child.kill('SIGINT');
  server.close();
  writeFileSync(OUT, JSON.stringify({ why, hits, lines }, null, 2));
  console.log(`finished: ${why}; ${lines.length} probe lines, ${hits.length} LAN hits`);
  setTimeout(() => process.exit(0), 500);
};
const onData = (chunk) => {
  buffer += chunk.toString();
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    const i = line.indexOf('S2PROBE');
    if (i >= 0) {
      lines.push(line.slice(i));
      if (line.includes('S2PROBE-DONE')) finish('done');
    } else if (/error|fatal|crash|terminat/i.test(line)) {
      lines.push(`OTHER ${line.slice(0, 300)}`);
    }
  }
};
child.stdout.on('data', onData);
child.stderr.on('data', onData);
child.on('exit', (code) => lines.push(`OTHER devicectl exited ${code}`));
setTimeout(() => finish('bound'), BOUND_MS);
