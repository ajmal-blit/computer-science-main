'use strict';

const { createBackendApp } = require('../backend/server.js');

let backendApp;

function getBackendApp() {
  if (!backendApp) {
    backendApp = createBackendApp(process.env);
  }
  return backendApp;
}

const ROUTE_METHODS = new Map([
  ['/healthz', ['GET']],
  ['/api/health', ['GET']],
  ['/api/auth/login', ['POST']],
  ['/api/forum/queries', ['POST']],
  ['/api/forum/answers', ['POST']]
]);

function sendRouteError(res, status, code, message, allow) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (allow) res.setHeader('Allow', allow);
  res.end(JSON.stringify({ error: { code, message } }));
}

module.exports = async function handler(req, res) {
  // Reject unknown paths and methods before initializing Firebase. This keeps
  // the public proxy surface narrow even when backend configuration is absent.
  if (req.method !== 'OPTIONS') {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname.replace(/\\/+$/, '') || '/';
    const methods = ROUTE_METHODS.get(pathname);
    if (!methods) {
      sendRouteError(res, 404, 'not-found', 'Endpoint not found.');
      return;
    }
    if (!methods.includes(req.method)) {
      sendRouteError(res, 405, 'method-not-allowed', 'Method not allowed.', methods.join(', '));
      return;
    }
  }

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
