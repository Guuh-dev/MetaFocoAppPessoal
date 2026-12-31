/**
 * Loopback-only QA backend used by the Android emulator workflow.
 * Binds 127.0.0.1 so the synthetic server is never exposed outside the runner,
 * and relies on the bundled server.mjs (built by `npm run build:server`).
 */
import { createMetaApp } from '../../server.mjs';

const app = await createMetaApp({ env: process.env, enableViteDev: false, restoreWhatsApp: false });
const port = Number(process.env.PORT || 4406);
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`[qa-backend] META QA listening on http://127.0.0.1:${port} (loopback only)`);
});

let closing = false;
const shutdown = (signal) => {
  if (closing) return;
  closing = true;
  console.log(`[qa-backend] shutting down (${signal})`);
  const force = setTimeout(() => process.exit(0), 5000);
  force.unref();
  server.close(() => {
    const disposeMcp = app.locals.disposeMcp;
    Promise.resolve(disposeMcp ? disposeMcp() : undefined)
      .catch(() => {})
      .finally(() => process.exit(0));
  });
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
