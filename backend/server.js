'use strict';

const http = require('node:http');
const { resolveBackendConfig } = require('./config.cjs');
const { createFirebaseRestClient } = require('./firebase-rest.cjs');
const { createPortalHandlers } = require('./handlers.cjs');

function createBackendApp(env = process.env, options = {}) {
  const config = resolveBackendConfig(env);
  const rtdb = options.rtdb || createFirebaseRestClient(config);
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

if (require.main === module) {
  const port = Number(process.env.PORT || 5501);
  const host = process.env.HOST || (process.env.FIREBASE_EMULATOR_MODE === 'true' ? '127.0.0.1' : '0.0.0.0');
  const app = createBackendApp(process.env);
  const server = http.createServer((req, res) => app.routeRequest(req, res));
  server.listen(port, host, () => {
    console.log(`Portal security backend (${app.config.mode}) listening on http://${host}:${port}`);
  });
}

module.exports = { createBackendApp };
