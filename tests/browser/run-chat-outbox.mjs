// Manual browser harness; serves only synthetic data on loopback.
import { build } from 'esbuild';
import { createServer } from 'node:http';

const bundle = await build({
  entryPoints: ['tests/browser/chatOutbox.browser.ts'],
  bundle: true, write: false, format: 'iife', platform: 'browser',
});
const script = bundle.outputFiles[0].text;
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/test.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    res.end(script);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><title>Outbox browser test</title><body>RUNNING<script src="/test.js"></script></body>');
});
server.listen(4179, '127.0.0.1', () => console.log('Open http://127.0.0.1:4179/ in a browser; stop with Ctrl+C.'));
