import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// fileURLToPath, not URL.pathname: on Windows .pathname is "/C:/...", which bash cannot open.
const script = fileURLToPath(new URL('../scripts/smoke-check.sh', import.meta.url));
const shell = '<!doctype html><html><head><title>PurpleWave</title><script type="module" crossorigin src="/app/assets/index.js"></script></head><body><div id="root"></div></body></html>';
const routes = {
  '/app/': [200, shell],
  '/app/assets/index.js': [200, 'createElement("input",{id:"login-email"});createElement("input",{id:"login-password"})'],
  '/no-title/': [200, shell.replace('<title>PurpleWave</title>', '<title>Other</title>')],
  '/no-form/': [200, shell.replace('/app/assets/index.js', '/no-form/assets/index.js')],
  '/no-form/assets/index.js': [200, 'console.log("no sign-in form")'],
};

function withServer(fn) {
  return async () => {
    const server = createServer((req, res) => {
      const [status, body] = routes[req.url] || [404, 'not found'];
      res.writeHead(status, { 'content-type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html' }).end(body);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
  };
}

// Run asynchronously so the in-process test server can answer curl.
function run(...urls) {
  const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  return new Promise(resolve => execFile('bash', [script, ...urls], { env }, (error, stdout, stderr) => {
    resolve({ code: error ? error.code : 0, out: stdout + stderr });
  }));
}

const hasCurl = spawnSync('curl', ['--version']).status === 0;
// Windows shells without Git Bash on PATH (plain PowerShell) cannot run the script at all.
const hasBash = spawnSync('bash', ['--version']).status === 0;

test('passes for a client-rendered shell whose bundle contains the sign-in form', { skip: !hasCurl || !hasBash }, withServer(async base => {
  const { code, out } = await run(`${base}/app/`);
  assert.equal(code, 0, out);
  assert.match(out, /PASS: .*\/app\//);
}));

test('checks every URL and reports each failure accurately', { skip: !hasCurl || !hasBash }, withServer(async base => {
  const { code, out } = await run(`${base}/missing/`, `${base}/no-title/`, `${base}/no-form/`, 'http://127.0.0.1:9/', `${base}/app/`);
  assert.equal(code, 1, out);
  assert.match(out, /HTTP 404 from .*\/missing\//);
  assert.match(out, /PurpleWave <title> missing from .*\/no-title\//);
  assert.match(out, /Sign-in email field missing from bundle .*\/no-form\/assets\/index\.js/);
  assert.match(out, /No HTTP response from http:\/\/127\.0\.0\.1:9\/ \(connection failed or timed out\)/);
  assert.match(out, /PASS: .*\/app\//);
  assert.match(out, /Sign-in password field missing from bundle .*\/no-form\/assets\/index\.js/);
  assert.match(out, /5 smoke check failure\(s\)\./);
}));

test('requires at least one URL', { skip: !hasBash }, () => {
  const result = spawnSync('bash', [script]);
  assert.equal(result.status, 2);
});
