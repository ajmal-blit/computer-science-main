'use strict';

const crypto = require('node:crypto');

const ALLOWED_ROUTES = new Map([
  ['/api/health', new Set(['GET'])],
  ['/api/auth/login', new Set(['POST'])],
  ['/api/forum/queries', new Set(['POST'])],
  ['/api/forum/answers', new Set(['POST'])]
]);

function resolveTargetBackendUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL is not configured.'), { status: 503 });
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL is invalid.'), { status: 503 });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('PORTAL_BACKEND_URL must use HTTPS.'), { status: 503 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL must not contain credentials.'), { status: 503 });
  }
  return parsed.origin;
}

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function readRawBody(req, maxBytes = 16 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return Promise.resolve(req.body);
    return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        if (typeof req.destroy === 'function') req.destroy();
        reject(Object.assign(new Error('Payload too large.'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error('Failed to read request body.'), { status: 400 }));
    });
  });
}

module.exports = async function handler(req, res) {
  const pathname = new URL(req.url || '/', 'https://localhost').pathname.replace(/\/+$/, '');
  const allowedMethods = ALLOWED_ROUTES.get(pathname);
  if (!allowedMethods) {
    sendJson(res, 404, { error: { code: 'not-found', message: 'Endpoint not found.' } });
    return;
  }
  if (!allowedMethods.has(req.method)) {
    sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed.' } });
    return;
  }

  let backendOrigin;
  try {
    backendOrigin = resolveTargetBackendUrl(process.env.PORTAL_BACKEND_URL);
  } catch (err) {
    sendJson(res, err.status || 503, { error: { code: 'backend-unconfigured', message: err.message } });
    return;
  }

  let bodyText = '';
  if (req.method === 'POST') {
    try {
      bodyText = await readRawBody(req);
    } catch (err) {
      sendJson(res, err.status || 400, { error: { code: 'invalid-request', message: err.message } });
      return;
    }
  }

  const upstreamHeaders = {
    Accept: 'application/json',
    'X-Request-Id': crypto.randomUUID()
  };
  if (req.headers['content-type']) upstreamHeaders['Content-Type'] = String(req.headers['content-type']);
  if (req.headers.authorization) upstreamHeaders.Authorization = String(req.headers.authorization);
  if (req.headers.origin) upstreamHeaders.Origin = String(req.headers.origin);
  if (req.headers['x-forwarded-for']) {
    upstreamHeaders['X-Forwarded-For'] = String(req.headers['x-forwarded-for']);
  } else if (req.headers['x-real-ip']) {
    upstreamHeaders['X-Forwarded-For'] = String(req.headers['x-real-ip']);
  }
  if (process.env.PORTAL_PROXY_SHARED_SECRET) {
    upstreamHeaders['X-Portal-Proxy-Secret'] = String(process.env.PORTAL_PROXY_SHARED_SECRET);
  }

  try {
    const upstream = await fetch(`${backendOrigin}${pathname}`, {
      method: req.method,
      headers: upstreamHeaders,
      ...(req.method === 'POST' ? { body: bodyText } : {})
    });
    const text = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    res.end(text);
  } catch (_) {
    sendJson(res, 502, { error: { code: 'backend-unavailable', message: 'Authentication backend is temporarily unavailable.' } });
  }
};
