'use strict';

const http = require('node:http');
const { resolveBackendConfig } = require('./config.cjs');
const { createFirebaseRestClient } = require('./firebase-rest.cjs');
const { createFirebaseAdminClient } = require('./firebase-admin.cjs');
const { createPortalHandlers } = require('./handlers.cjs');

function createBackendApp(env = process.env, options = {}) {
  const config = resolveBackendConfig(env);
  const rtdb = options.rtdb || (
    config.mode === 'local-staging'
      ? createFirebaseAdminClient(config, { env })
      : createFirebaseRestClient(config)
  );
  const handlers = createPortalHandlers({
    config,
    rtdb,
    now: options.now,
    logEvent: options.logEvent || ((eventName, meta) => {
      console.log(JSON.stringify({ ts: new Date().toISOString(), event: eventName, status: meta?.status || 0 }));
    })
  });
  return { config, rtdb, ...handlers };
}

function attachGracefulShutdown(server, logger = console, onClose = null) {
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_start', signal }));
    server.close(async () => {
      if (typeof onClose === 'function') await onClose().catch(() => {});
      logger.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_complete', signal }));
      process.exitCode = 0;
    });
    const timer = setTimeout(() => process.exit(1), 8000);
    if (typeof timer.unref === 'function') timer.unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  const port = Number(process.env.PORT || 5501);
  const app = createBackendApp(process.env);
  const host = process.env.HOST || (app.config.mode === 'emulator' || app.config.mode === 'local-staging' ? '127.0.0.1' : '0.0.0.0');
  if (app.config.mode === 'local-staging' && host !== '127.0.0.1') {
    throw new Error('Local staging broker must bind exclusively to 127.0.0.1.');
  }
  const server = http.createServer((req, res) => app.routeRequest(req, res));
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  attachGracefulShutdown(server, console, () => (app.rtdb && typeof app.rtdb.close === 'function' ? app.rtdb.close() : Promise.resolve()));
  server.listen(port, host, () => {
    console.log(`Portal security backend (${app.config.mode}) listening on http://${host}:${port}`);
  });
}

module.exports = { createBackendApp, attachGracefulShutdown };
