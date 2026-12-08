const http = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { handleSession, linkId, sessionPath } = require('./lib/session-api');
const { memoryStore } = require('./lib/session-store');
const { headers: [{ headers: siteHeaders }] } = require('./vercel.json');

const store = memoryStore();
const headers = Object.fromEntries(siteHeaders.map(({ key, value }) => [key, value]));
const assets = new Map(
  Object.entries({
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/map.js': ['map.js', 'text/javascript; charset=utf-8'],
  }).map(([path, [name, type]]) => [path, { type, body: readFileSync(join(__dirname, 'public', name)) }])
);
const viewerPath = new RegExp(`^/live/${linkId}$`);

async function handle(req, res) {
  const path = req.url.split('?')[0];
  const method = req.method;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);

  const match = path.match(sessionPath);
  if (match) {
    const body = method === 'POST' || method === 'PUT' ? Readable.toWeb(req) : undefined;
    const request = new Request(new URL(path, 'http://localhost'), {
      method, headers: req.headers, body, duplex: 'half',
    });
    const response = await handleSession(request, store, match[1] ?? null);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  const asset = assets.get(viewerPath.test(path) ? '/' : path);
  if (asset && (method === 'GET' || method === 'HEAD')) {
    res.writeHead(200, { 'Content-Type': asset.type });
    res.end(method === 'HEAD' ? undefined : asset.body);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Page not found.' }));
}

const port = Number(process.env.PORT ?? 3000);
http.createServer({ requestTimeout: 15_000 }, (req, res) => {
  handle(req, res).catch(() => {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'The server could not complete this request.' }));
  });
}).listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log(`Live Location is running at http://localhost:${port}`);
});
