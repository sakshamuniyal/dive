// Serves web/index.html on this computer only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const port = +process.env.PORT || 5173, page = new URL('../web/index.html', import.meta.url);
createServer((req, res) => {
  if (req.url.split('?')[0] !== '/') { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(page));
}).listen(port, '127.0.0.1', () => console.log(`Dive is at http://localhost:${port}`));
