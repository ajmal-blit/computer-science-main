'use strict';

const crypto = require('node:crypto');
const {
  verifyPasswordScrypt,
  hmacKey,
  resolveClientIp
} = require('./crypto-utils.cjs');
const { provisionCredentialVerifier } = require('./provision.cjs');
const {
  reserveAttemptSlot,
  releasePendingSlot,
  recordFailureAttempt,
  consumeForumQuota,
  clearBucket,
  cleanupExpiredBuckets
} = require('./rate-limiter.cjs');

const SUPPORTED_ROLES = new Set(['student', 'teacher', 'admin']);
const QUERY_ALLOWED_FIELDS = new Set(['text']);
const ANSWER_ALLOWED_FIELDS = new Set(['queryId', 'text']);
const MAX_BODY_BYTES = 16 * 1024;

function normalizeRegNo(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}

function isValidRegNo(value) {
  const reg = normalizeRegNo(value);
  return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
}

function cleanText(value, maxLen) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeForumAuthor(mapping) {
  const role = String((mapping && mapping.role) || '').toLowerCase();
  const regNo = normalizeRegNo(mapping && mapping.regNo);
  const rawName = cleanText(mapping && mapping.name, 80);
  if (!rawName || normalizeRegNo(rawName) === regNo) {
    if (role === 'admin') return 'Department Admin';
    if (role === 'teacher') return 'Department Faculty';
    return 'CS Student';
  }
  return rawName;
}

function formatForumRole(role) {
  const normalized = String(role || '').toLowerCase();
  if (normalized === 'admin') return 'Admin';
  if (normalized === 'teacher') return 'Teacher';
  return 'Student';
}

function readJsonBody(req) {
  if (req && req.body !== undefined) {
    if (typeof req.body === 'object' && req.body !== null) return Promise.resolve(req.body);
    if (typeof req.body === 'string') {
      try { return Promise.resolve(JSON.parse(req.body)); }
      catch (_) { return Promise.reject(Object.assign(new Error('Invalid JSON payload.'), { status: 400 })); }
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        if (typeof req.destroy === 'function') req.destroy();
        reject(Object.assign(new Error('Request payload too large.'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (_) {
        reject(Object.assign(new Error('Invalid JSON payload.'), { status: 400 }));
      }
    });
    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error('Unable to read request body.'), { status: 400 }));
    });
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  };
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

function applyCors(req, res, config) {
  const origin = req.headers && req.headers.origin;
  if (!origin) return true;
  if (!config.allowedOrigins.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  return true;
}

function extractBearerToken(req) {
  const header = String((req.headers && req.headers.authorization) || '');
  const match = header.match(/^Bearer\s+([A-Za-z0-9._-]+)$/i);
  return match ? match[1] : null;
}

function verifyProxySecret(req, expectedSecret) {
  if (!expectedSecret) return true;
  const presented = String((req.headers && req.headers['x-portal-proxy-secret']) || '');
  if (!presented) return false;
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  const actualBuf = Buffer.from(presented, 'utf8');
  return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function hasOnlyAllowedKeys(obj, allowedSet) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  return Object.keys(obj).every((key) => allowedSet.has(key));
}

function createPortalHandlers({ config, rtdb, now = () => Date.now(), logEvent = () => {} }) {
  async function authenticateForumCaller(req) {
    const token = extractBearerToken(req);
    if (!token) {
      throw Object.assign(new Error('Authentication required.'), { status: 401, code: 'auth/unauthenticated' });
    }
    let verified;
    try {
      verified = await rtdb.verifyIdToken(token);
    } catch (_) {
      throw Object.assign(new Error('Invalid or expired authentication token.'), { status: 401, code: 'auth/invalid-token' });
    }
    const mapping = await rtdb.rtdbGet(`authUsers/${verified.uid}`);
    const regNo = normalizeRegNo(mapping && mapping.regNo);
    const role = String((mapping && mapping.role) || '').toLowerCase();
    if (!mapping || !isValidRegNo(regNo) || !SUPPORTED_ROLES.has(role)) {
      throw Object.assign(new Error('Account has no valid portal mapping.'), { status: 403, code: 'auth/user-mapping-missing' });
    }
    return { uid: verified.uid, mapping: { ...mapping, regNo, role } };
  }

  async function handleLogin(req, res) {
    const nowMs = now();
    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { error: { code: 'auth/invalid-request', message: error.message } });
      return;
    }

    const regNo = normalizeRegNo(body && body.regNo);
    const password = typeof (body && body.password) === 'string' ? body.password : '';
    const clientIp = resolveClientIp(req, config.trustProxyMode, config.trustProxyHops);
    const netKey = hmacKey(config.hmacSecret, 'login-net', clientIp);
    const netPath = `serverPrivate/rateLimits/loginNetworks/${netKey}`;
    const slotId = crypto.randomBytes(8).toString('hex');

    const netSlot = await reserveAttemptSlot(rtdb, netPath, slotId, {
      nowMs,
      windowMs: config.networkWindowMs,
      maxAttempts: config.networkMaxFailures
    });
    if (!netSlot.allowed) {
      logEvent('login_rate_limited_network', { status: 429 });
      sendJson(
        res,
        429,
        { error: { code: 'auth/too-many-requests', message: 'Too many login attempts. Please wait and try again.' } },
        { 'Retry-After': String(netSlot.retryAfterSec) }
      );
      return;
    }

    const acctBucketSeed = (regNo || 'EMPTY').slice(0, 64);
    const acctRateKey = hmacKey(config.hmacSecret, 'login-acct', acctBucketSeed);
    const acctRatePath = `serverPrivate/rateLimits/loginAccounts/${acctRateKey}`;
    const acctSlot = await reserveAttemptSlot(rtdb, acctRatePath, slotId, {
      nowMs,
      windowMs: config.accountWindowMs,
      maxAttempts: config.accountMaxFailures
    });
    if (!acctSlot.allowed) {
      await releasePendingSlot(rtdb, netPath, slotId, nowMs, config.networkWindowMs).catch(() => {});
      logEvent('login_rate_limited_account', { status: 429 });
      sendJson(
        res,
        429,
        { error: { code: 'auth/too-many-requests', message: 'Too many login attempts. Please wait and try again.' } },
        { 'Retry-After': String(acctSlot.retryAfterSec) }
      );
      return;
    }

    let released = false;
    try {
      const credentialKey = hmacKey(config.hmacSecret, 'auth-acct', regNo);
      let credentialRecord = isValidRegNo(regNo) && password.length >= 1 && password.length <= 128
        ? await rtdb.rtdbGet(`serverPrivate/authAccounts/${credentialKey}`)
        : null;

      let passwordMatches = await verifyPasswordScrypt(password, credentialRecord, config.scrypt);
      let mapping = null;
      if (passwordMatches && credentialRecord && credentialRecord.uid && !credentialRecord.disabled) {
        mapping = await rtdb.rtdbGet(`authUsers/${credentialRecord.uid}`);
      }
      let mappedReg = normalizeRegNo(mapping && mapping.regNo);
      let mappedRole = String((mapping && mapping.role) || '').toLowerCase();
      let mappingValid = Boolean(
        mapping &&
        isValidRegNo(mappedReg) &&
        mappedReg === regNo &&
        SUPPORTED_ROLES.has(mappedRole)
      );

      // Compatibility with existing department accounts: older portal records
      // keep the original password at globalStudentDB/<regNo>/password. If the
      // newer scrypt verifier is absent or stale, validate it only on the
      // server, resolve the trusted UID mapping, then migrate to scrypt.
      if (!mappingValid && !(credentialRecord && credentialRecord.disabled) && isValidRegNo(regNo) && password.length >= 1 && password.length <= 128) {
        const legacyRecord = await rtdb.rtdbGet(`globalStudentDB/${regNo}`);
        const storedPassword = legacyRecord && legacyRecord.password;
        const supplied = Buffer.from(password, 'utf8');
        const stored = typeof storedPassword === 'string' ? Buffer.from(storedPassword, 'utf8') : Buffer.alloc(0);
        const legacyPasswordMatches = stored.length > 0 &&
          supplied.length === stored.length &&
          crypto.timingSafeEqual(supplied, stored);

        if (legacyPasswordMatches) {
          const allMappings = (await rtdb.rtdbGet('authUsers')) || {};
          const entry = Object.entries(allMappings).find(([, candidate]) =>
            normalizeRegNo(candidate && candidate.regNo) === regNo
          );
          if (entry) {
            const [legacyUid, legacyMapping] = entry;
            const legacyRole = String((legacyMapping && legacyMapping.role) || '').toLowerCase();
            if (SUPPORTED_ROLES.has(legacyRole)) {
              mapping = legacyMapping;
              mappedReg = normalizeRegNo(mapping.regNo);
              mappedRole = legacyRole;
              mappingValid = mappedReg === regNo;
              if (mappingValid) {
                await provisionCredentialVerifier({ config, rtdb, regNo, uid: legacyUid, password });
                credentialRecord = { uid: legacyUid };
                passwordMatches = true;
              }
            }
          }
        }
      }

      if (!passwordMatches || !mappingValid) {
        const [acctState, netState] = await Promise.all([
          recordFailureAttempt(rtdb, acctRatePath, {
            nowMs,
            windowMs: config.accountWindowMs,
            maxFailures: config.accountMaxFailures,
            lockMs: config.accountLockMs,
            slotId
          }),
          recordFailureAttempt(rtdb, netPath, {
            nowMs,
            windowMs: config.networkWindowMs,
            maxFailures: config.networkMaxFailures,
            lockMs: config.networkLockMs,
            slotId
          })
        ]);
        released = true;

        await Promise.all([
          cleanupExpiredBuckets(rtdb, 'serverPrivate/rateLimits/loginAccounts', nowMs, 10),
          cleanupExpiredBuckets(rtdb, 'serverPrivate/rateLimits/loginNetworks', nowMs, 10)
        ]).catch(() => {});

        const hitAccountLock = acctState && acctState.lockedUntilMs > nowMs;
        const hitNetworkLock = netState && netState.lockedUntilMs > nowMs;
        if (hitAccountLock || hitNetworkLock) {
          const until = Math.max((acctState && acctState.lockedUntilMs) || 0, (netState && netState.lockedUntilMs) || 0);
          const retryAfterSec = Math.max(1, Math.ceil((until - nowMs) / 1000));
          logEvent('login_locked_after_failure', { status: 429 });
          sendJson(
            res,
            429,
            { error: { code: 'auth/too-many-requests', message: 'Too many login attempts. Please wait and try again.' } },
            { 'Retry-After': String(retryAfterSec) }
          );
          return;
        }

        logEvent('login_failed_generic', { status: 401 });
        sendJson(res, 401, {
          error: {
            code: 'auth/invalid-login-credentials',
            message: 'Invalid registration number or password.'
          }
        });
        return;
      }

      await Promise.all([
        clearBucket(rtdb, acctRatePath).catch(() => {}),
        releasePendingSlot(rtdb, netPath, slotId, nowMs, config.networkWindowMs).catch(() => {})
      ]);
      released = true;

      const customToken = await rtdb.createCustomToken(credentialRecord.uid);
      logEvent('login_success', { status: 200 });
      sendJson(res, 200, { customToken });
    } finally {
      if (!released) {
        await Promise.all([
          releasePendingSlot(rtdb, acctRatePath, slotId, nowMs, config.accountWindowMs).catch(() => {}),
          releasePendingSlot(rtdb, netPath, slotId, nowMs, config.networkWindowMs).catch(() => {})
        ]);
      }
    }
  }

  async function handleForumQuery(req, res) {
    let caller;
    try {
      caller = await authenticateForumCaller(req);
    } catch (error) {
      sendJson(res, error.status || 401, { error: { code: error.code || 'PERMISSION_DENIED', message: error.message } });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { error: { code: 'forum/invalid-request', message: error.message } });
      return;
    }

    if (!hasOnlyAllowedKeys(body, QUERY_ALLOWED_FIELDS)) {
      sendJson(res, 400, { error: { code: 'forum/invalid-schema', message: 'Only question text is accepted.' } });
      return;
    }
    const text = cleanText(body.text, 1001);
    if (!text || text.length > 1000) {
      sendJson(res, 400, { error: { code: 'forum/invalid-text', message: 'Question text must be 1 to 1000 characters.' } });
      return;
    }

    const nowMs = now();
    if (caller.mapping.role !== 'admin') {
      const quotaKey = hmacKey(config.hmacSecret, 'forum-quota', caller.uid);
      const quotaPath = `serverPrivate/rateLimits/forumPosts/${quotaKey}`;
      const quota = await consumeForumQuota(rtdb, quotaPath, {
        nowMs,
        windowMs: config.forumWindowMs,
        maxPosts: config.forumMaxPostsPerWindow,
        maxQueries: config.forumMaxQueriesPerWindow,
        isQuery: true
      });
      if (!quota.allowed) {
        logEvent('forum_query_quota_exceeded', { status: 429 });
        sendJson(
          res,
          429,
          { error: { code: 'forum/quota-exceeded', message: 'Posting limit reached. Please wait before posting another question.' } },
          { 'Retry-After': String(quota.retryAfterSec) }
        );
        return;
      }
      await cleanupExpiredBuckets(rtdb, 'serverPrivate/rateLimits/forumPosts', nowMs, 10).catch(() => {});
    }

    const author = sanitizeForumAuthor(caller.mapping);
    const role = formatForumRole(caller.mapping.role);
    const timestamp = new Date(nowMs).toISOString();
    const publicQuery = { author, role, text, timestamp };

    const queryId = await rtdb.rtdbPush('cs_department_forum_queries_global', publicQuery);
    try {
      await rtdb.rtdbPut(`cs_department_forum_audit/queries/${queryId}`, {
        uid: caller.uid,
        regNo: caller.mapping.regNo,
        author,
        role,
        createdAt: timestamp,
        source: 'trusted-backend'
      });
    } catch (auditErr) {
      await rtdb.rtdbDelete(`cs_department_forum_queries_global/${queryId}`).catch(() => {});
      throw auditErr;
    }

    logEvent('forum_query_created', { status: 201 });
    sendJson(res, 201, { id: queryId, query: publicQuery });
  }

  async function handleForumAnswer(req, res) {
    let caller;
    try {
      caller = await authenticateForumCaller(req);
    } catch (error) {
      sendJson(res, error.status || 401, { error: { code: error.code || 'PERMISSION_DENIED', message: error.message } });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, error.status || 400, { error: { code: 'forum/invalid-request', message: error.message } });
      return;
    }

    if (!hasOnlyAllowedKeys(body, ANSWER_ALLOWED_FIELDS)) {
      sendJson(res, 400, { error: { code: 'forum/invalid-schema', message: 'Only queryId and answer text are accepted.' } });
      return;
    }
    const queryId = String(body.queryId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(queryId)) {
      sendJson(res, 400, { error: { code: 'forum/invalid-query-id', message: 'Invalid question identifier.' } });
      return;
    }
    const text = cleanText(body.text, 1001);
    if (!text || text.length > 1000) {
      sendJson(res, 400, { error: { code: 'forum/invalid-text', message: 'Answer text must be 1 to 1000 characters.' } });
      return;
    }

    const parentQuery = await rtdb.rtdbGet(`cs_department_forum_queries_global/${queryId}`);
    if (!parentQuery || typeof parentQuery !== 'object' || typeof parentQuery.text !== 'string') {
      sendJson(res, 404, { error: { code: 'forum/query-not-found', message: 'Target question does not exist.' } });
      return;
    }

    const nowMs = now();
    if (caller.mapping.role !== 'admin') {
      const quotaKey = hmacKey(config.hmacSecret, 'forum-quota', caller.uid);
      const quotaPath = `serverPrivate/rateLimits/forumPosts/${quotaKey}`;
      const quota = await consumeForumQuota(rtdb, quotaPath, {
        nowMs,
        windowMs: config.forumWindowMs,
        maxPosts: config.forumMaxPostsPerWindow,
        maxQueries: config.forumMaxQueriesPerWindow,
        isQuery: false
      });
      if (!quota.allowed) {
        logEvent('forum_answer_quota_exceeded', { status: 429 });
        sendJson(
          res,
          429,
          { error: { code: 'forum/quota-exceeded', message: 'Posting limit reached. Please wait before posting another reply.' } },
          { 'Retry-After': String(quota.retryAfterSec) }
        );
        return;
      }
    }

    const author = sanitizeForumAuthor(caller.mapping);
    const role = formatForumRole(caller.mapping.role);
    const timestamp = new Date(nowMs).toISOString();
    const publicAnswer = { author, role, text, timestamp };

    const answerId = await rtdb.rtdbPush(`cs_department_forum_queries_global/${queryId}/answers`, publicAnswer);
    try {
      await rtdb.rtdbPut(`cs_department_forum_audit/answers/${queryId}/${answerId}`, {
        uid: caller.uid,
        regNo: caller.mapping.regNo,
        queryId,
        author,
        role,
        createdAt: timestamp,
        source: 'trusted-backend'
      });
    } catch (auditErr) {
      await rtdb.rtdbDelete(`cs_department_forum_queries_global/${queryId}/answers/${answerId}`).catch(() => {});
      throw auditErr;
    }

    logEvent('forum_answer_created', { status: 201 });
    sendJson(res, 201, { id: answerId, queryId, answer: publicAnswer });
  }

  async function routeRequest(req, res) {
    if (!applyCors(req, res, config)) {
      sendJson(res, 403, { error: { code: 'cors/origin-denied', message: 'Origin is not allowed.' } });
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const urlPath = new URL(req.url || '/', 'http://localhost').pathname.replace(/\/+$/, '');
    if (req.method === 'GET' && urlPath === '/healthz') {
      sendJson(res, 200, { ok: true, mode: config.mode });
      return;
    }
    if (!verifyProxySecret(req, config.proxySharedSecret)) {
      sendJson(res, 403, { error: { code: 'proxy/untrusted-origin', message: 'Request must arrive through the authorized portal edge.' } });
      return;
    }
    try {
      if (req.method === 'GET' && urlPath === '/api/health') {
        sendJson(res, 200, { ok: true, mode: config.mode });
        return;
      }
      if (req.method === 'POST' && urlPath === '/api/auth/login') {
        await handleLogin(req, res);
        return;
      }
      if (req.method === 'POST' && urlPath === '/api/forum/queries') {
        await handleForumQuery(req, res);
        return;
      }
      if (req.method === 'POST' && urlPath === '/api/forum/answers') {
        await handleForumAnswer(req, res);
        return;
      }
      sendJson(res, 404, { error: { code: 'not-found', message: 'Endpoint not found.' } });
    } catch (error) {
      logEvent('backend_internal_error', { status: 500 });
      sendJson(res, 500, { error: { code: 'internal-error', message: 'Service temporarily unavailable.' } });
    }
  }

  return { routeRequest, handleLogin, handleForumQuery, handleForumAnswer };
}

module.exports = {
  createPortalHandlers,
  normalizeRegNo,
  isValidRegNo,
  sanitizeForumAuthor
};
