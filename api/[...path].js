'use strict';

const { createBackendApp } = require('../backend/server.js');

let backendApp;

function getBackendApp() {
  if (!backendApp) {
    backendApp = createBackendApp(process.env);
  }
  return backendApp;
}

module.exports = async function handler(req, res) {
  try {
    const app = getBackendApp();

    // This Vercel function is the trusted edge for the backend. Preserve the
    // optional shared-secret check without exposing the secret to browsers.
    const trustedReq = Object.create(req);
    trustedReq.headers = {
      ...(req.headers || {}),
      'x-portal-proxy-secret': process.env.PORTAL_PROXY_SHARED_SECRET || ''
    };

    await app.routeRequest(trustedReq, res);
  } catch (error) {
    console.error(JSON.stringify({
      event: 'portal_api_initialization_failed',
      message: String(error && error.message || 'Unknown error')
    }));
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({
        error: {
          code: 'backend-unconfigured',
          message: 'The portal authentication service is not configured correctly.'
        }
      }));
    }
  }
};
