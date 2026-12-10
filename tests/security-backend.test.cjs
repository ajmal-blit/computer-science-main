'use strict';

const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const { resolveBackendConfig } = require('../backend/config.cjs');
const { hmacKey, resolveClientIp } = require('../backend/crypto-utils.cjs');
const { createPortalHandlers, sanitizeForumAuthor } = require('../backend/handlers.cjs');
const { provisionCredentialVerifier } = require('../backend/provision.cjs');
const { cleanupExpiredBuckets } = require('../backend/rate-limiter.cjs');
const { createForumBackup, verifyForumMigration, scrubForumRecords } = require('../scripts/scrub-forum-regno.cjs');
const { provisionFromStudentDb, resetAccountCredentials } = require('../scripts/provision-broker-accounts.cjs');
const {
  SYNTHETIC_ACCOUNTS,
  resolveProvisioningTarget,
  provisionSyntheticStagingAccounts,
  cleanupSyntheticStagingAccounts
} = require('../scripts/provision-staging-accounts.cjs');
const {
  validateStagingBuildConfig,
  prepareStagingClient
} = require('../scripts/prepare-staging-client.cjs');
const vercelApiProxy = require('../api/[...path].js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function createInMemoryRtdb(initialData = {}, validTokens = new Map()) {
  const db = JSON.parse(JSON.stringify(initialData));
  const locks = new Map();
  let pushSeq = 1;

  function splitPath(pathName) {
    return String(pathName || '').split('/').filter(Boolean);
  }
  function getAt(pathName) {
    let cur = db;
    for (const seg of splitPath(pathName)) {
      if (!cur || typeof cur !== 'object') return null;
      cur = cur[seg];
    }
    return cur === undefined ? null : JSON.parse(JSON.stringify(cur));
  }
  function setAt(pathName, value) {
    const parts = splitPath(pathName);
    if (!parts.length) throw new Error('Cannot overwrite root');
    let cur = db;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      if (!cur[seg] || typeof cur[seg] !== 'object') cur[seg] = {};
      cur = cur[seg];
    }
    if (value === null || value === undefined) delete cur[parts[parts.length - 1]];
    else cur[parts[parts.length - 1]] = JSON.parse(JSON.stringify(value));
  }
  async function withLock(pathName, fn) {
    const prev = locks.get(pathName) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => { release = resolve; });
    const chain = prev.then(() => next);
    locks.set(pathName, chain);
    try {
      await prev;
      return await fn();
    } finally {
      release();
      if (locks.get(pathName) === chain) locks.delete(pathName);
    }
  }

  return {
    db,
    async rtdbGet(pathName, query = {}) {
      const value = getAt(pathName);
      if (query && query.shallow === 'true' && value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).map((k) => [k, true]));
      }
      return value;
    },
    async rtdbPut(pathName, value) { setAt(pathName, value); return getAt(pathName); },
    async rtdbDelete(pathName) { setAt(pathName, null); },
    async rtdbPush(pathName, value) {
      const key = `-SynthPush${pushSeq++}`;
      setAt(`${pathName}/${key}`, value);
      return key;
    },
    async rtdbCasTransaction(pathName, updateFn) {
      return withLock(pathName, async () => {
        // Yield once microtask-wise so concurrent requests exercise real lock serialization.
        await Promise.resolve();
        const current = getAt(pathName);
        const nextVal = updateFn(current);
        if (nextVal === undefined) return { committed: false, value: current };
        setAt(pathName, nextVal);
        return { committed: true, value: getAt(pathName) };
      });
    },
    async verifyIdToken(token) {
      const match = validTokens.get(token);
      if (!match) throw new Error('Invalid token');
      return match;
    },
    async createCustomToken(uid) {
      return `custom-token-for:${uid}`;
    }
  };
}

async function invoke(handlers, method, urlPath, bodyObj, { headers = {}, ip = '10.0.0.10' } = {}) {
  const rawBody = bodyObj === undefined ? '' : JSON.stringify(bodyObj);
  const req = Readable.from(rawBody ? [Buffer.from(rawBody, 'utf8')] : []);
  req.method = method;
  req.url = urlPath;
  req.headers = headers;
  req.socket = { remoteAddress: ip };

  let statusCode = 0;
  let responseHeaders = {};
  let responseText = '';
  const res = {
    setHeader(k, v) { responseHeaders[k.toLowerCase()] = v; },
    writeHead(status, extra = {}) {
      statusCode = status;
      for (const [k, v] of Object.entries(extra)) {
        responseHeaders[k.toLowerCase()] = v;
      }
    },
    end(chunk) {
      responseText = chunk ? String(chunk) : '';
    }
  };

  await handlers.routeRequest(req, res);
  return {
    status: statusCode,
    headers: responseHeaders,
    body: responseText ? JSON.parse(responseText) : null
  };
}

function makeTestEnv(overrides = {}) {
  return resolveBackendConfig({
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: 'demo-cs-dept-local',
    LOGIN_ACCOUNT_MAX_FAILURES: '3',
    LOGIN_ACCOUNT_WINDOW_MS: '5000',
    LOGIN_ACCOUNT_LOCK_MS: '5000',
    LOGIN_NETWORK_MAX_FAILURES: '6',
    LOGIN_NETWORK_WINDOW_MS: '5000',
    LOGIN_NETWORK_LOCK_MS: '5000',
    FORUM_QUOTA_WINDOW_MS: '5000',
    FORUM_QUOTA_MAX_QUERIES: '2',
    FORUM_QUOTA_MAX_POSTS: '4',
    ...overrides
  });
}

test('backend config fails closed in cloud mode without strong HMAC secret or valid HTTPS settings', () => {
  assert.throws(() => resolveBackendConfig({ FIREBASE_PROJECT_ID: 'cs-database-42dd0' }), /FIREBASE_DATABASE_URL/);
  assert.throws(() => resolveBackendConfig({
    FIREBASE_PROJECT_ID: 'cs-database-42dd0',
    FIREBASE_DATABASE_URL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    AUTH_RATE_LIMIT_HMAC_SECRET: 'too-short'
  }), /at least 32 characters/);
  assert.throws(() => resolveBackendConfig({
    FIREBASE_PROJECT_ID: 'cs-database-42dd0',
    FIREBASE_DATABASE_URL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    AUTH_RATE_LIMIT_HMAC_SECRET: 'a-very-strong-non-emulator-secret-key-at-least-32-chars',
    ALLOWED_CORS_ORIGINS: 'https://*.vercel.app'
  }), /exact HTTPS origins only/);
  assert.throws(() => resolveBackendConfig({ FIREBASE_EMULATOR_MODE: 'true', AUTH_SCRYPT_N: '4096' }), /AUTH_SCRYPT_N/);

  const customScrypt = resolveBackendConfig({
    FIREBASE_EMULATOR_MODE: 'true',
    AUTH_SCRYPT_N: '32768',
    AUTH_SCRYPT_R: '8',
    AUTH_SCRYPT_P: '1',
    AUTH_SCRYPT_KEYLEN: '64',
    TRUST_PROXY_MODE: 'hops',
    TRUST_PROXY_HOPS: '2'
  });
  assert.deepEqual(customScrypt.scrypt, { N: 32768, r: 8, p: 1, keylen: 64 });
  assert.equal(resolveClientIp({
    headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.10, 10.0.0.2' },
    socket: { remoteAddress: '127.0.0.1' }
  }, 'hops', 2), '203.0.113.10');
});

test('Auth broker enforces per-account & network limits, atomic concurrency, window expiration, HMAC storage, and anti-enumeration', async () => {
  const config = makeTestEnv({ TRUST_PROXY_MODE: 'rightmost' });
  const logs = [];
  const rtdb = createInMemoryRtdb({
    authUsers: {
      'uid-stu-1': { regNo: 'GVAZSCS901', name: 'Student One', role: 'student' },
      'uid-stu-2': { regNo: 'GVAZSCS902', name: 'Student Two', role: 'student' }
    }
  });
  await provisionCredentialVerifier({ config, rtdb, regNo: 'GVAZSCS901', uid: 'uid-stu-1', password: 'CorrectPass!1' });
  await provisionCredentialVerifier({ config, rtdb, regNo: 'GVAZSCS902', uid: 'uid-stu-2', password: 'CorrectPass!2' });

  let nowMs = 1_000_000;
  const handlers = createPortalHandlers({
    config,
    rtdb,
    now: () => nowMs,
    logEvent: (evt, meta) => logs.push({ evt, meta })
  });

  // 1. Valid login returns customToken cleanly.
  const okRes = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'gvazscs901', password: 'CorrectPass!1' }, { ip: '198.51.100.1' });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.customToken, 'custom-token-for:uid-stu-1');

  // 2. Wrong password and unknown account return identical generic 401 body (anti-enumeration).
  const wrongPass = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'wrong' }, { ip: '198.51.100.2' });
  const unknownAcct = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS999', password: 'wrong' }, { ip: '198.51.100.3' });
  assert.equal(wrongPass.status, 401);
  assert.equal(unknownAcct.status, 401);
  assert.deepEqual(wrongPass.body, unknownAcct.body);

  // 3. Concurrent failures reserve slots atomically BEFORE scrypt so at most maxFailures=3 ever test passwords in a burst!
  const concurrent = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: `bad-${i}` }, { ip: `198.51.100.${10 + i}` })
    )
  );
  assert.ok(concurrent.filter((r) => r.status === 401).length <= 2, 'only remaining capacity before maxFailures=3 can reach 401');
  assert.ok(concurrent.filter((r) => r.status === 429).length >= 5, 'excess concurrent guesses are stopped immediately with 429');

  const validWhileLocked = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'CorrectPass!1' }, { ip: '198.51.100.2' });
  assert.equal(validWhileLocked.status, 429);
  assert.ok(Number(validWhileLocked.headers['retry-after']) >= 1);

  const otherUserStillAllowed = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS902', password: 'CorrectPass!2' }, { ip: '198.51.100.99' });
  assert.equal(otherUserStillAllowed.status, 200);

  // 4. Advance clock past window expiration -> restriction expires and login succeeds again + cleanup deletes expired buckets.
  nowMs += 15_000;
  const expiredDeleted = await cleanupExpiredBuckets(rtdb, 'serverPrivate/rateLimits/loginAccounts', nowMs);
  assert.ok(expiredDeleted >= 1);
  const afterExpiry = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'CorrectPass!1' }, { ip: '198.51.100.2' });
  assert.equal(afterExpiry.status, 200);

  // 5. Network-level throttling ignores spoofed X-Forwarded-For prefixes and throttles shared edge IP.
  for (let i = 0; i < 6; i += 1) {
    await invoke(
      handlers,
      'POST',
      '/api/auth/login',
      { regNo: `GVAZSCS80${i}`, password: 'wrong' },
      { headers: { 'x-forwarded-for': `203.0.113.${i}, 192.0.2.50` }, ip: '127.0.0.1' }
    );
  }
  const networkBlocked = await invoke(
    handlers,
    'POST',
    '/api/auth/login',
    { regNo: 'GVAZSCS902', password: 'CorrectPass!2' },
    { headers: { 'x-forwarded-for': '203.0.113.250, 192.0.2.50' }, ip: '127.0.0.1' }
  );
  assert.equal(networkBlocked.status, 429);

  // 6. Rate-limit keys and logs contain ZERO raw regNo, IPs, passwords, or custom tokens.
  const serializedRateLimits = JSON.stringify(rtdb.db.serverPrivate.rateLimits);
  const serializedAccounts = JSON.stringify(rtdb.db.serverPrivate.authAccounts);
  const serializedLogs = JSON.stringify(logs);
  for (const sensitive of ['GVAZSCS901', 'GVAZSCS902', '198.51.100', '192.0.2.50', 'CorrectPass!1', 'custom-token-for']) {
    assert.equal(serializedRateLimits.includes(sensitive), false, `rateLimits must not contain ${sensitive}`);
    assert.equal(serializedAccounts.includes('CorrectPass!1'), false, 'authAccounts must not contain plaintext passwords');
    assert.equal(serializedLogs.includes(sensitive), false, `logs must not contain ${sensitive}`);
  }
  const acctKey = hmacKey(config.hmacSecret, 'login-acct', 'GVAZSCS901');
  assert.ok(acctKey.length === 64);
});

test('Forum backend verifies tokens server-side, sanitizes regNo out of public posts, writes admin audit, and enforces quotas concurrently', async () => {
  const config = makeTestEnv();
  const tokens = new Map([
    ['tok-student', { uid: 'uid-stu-1' }],
    ['tok-teacher', { uid: 'uid-tch-1' }],
    ['tok-unmapped', { uid: 'uid-unmapped' }]
  ]);
  const rtdb = createInMemoryRtdb({
    authUsers: {
      'uid-stu-1': { regNo: 'GVAZSCS901', name: 'Alice  Student', role: 'student' },
      'uid-tch-1': { regNo: 'GVAZSCS902', name: 'GVAZSCS902', role: 'teacher' }
    },
    cs_department_forum_queries_global: {
      legacyQ1: {
        author: 'Legacy Poster',
        role: 'Student',
        text: 'Legacy question content',
        timestamp: '12/9/2026, 10:00:00 AM',
        regNo: 'GVAZSCS001',
        legacyExtra: true
      }
    }
  }, tokens);

  let nowMs = 2_000_000;
  const handlers = createPortalHandlers({ config, rtdb, now: () => nowMs });

  // Unauthenticated and unmapped callers denied.
  const noAuth = await invoke(handlers, 'POST', '/api/forum/queries', { text: 'Hi' });
  assert.equal(noAuth.status, 401);
  const unmapped = await invoke(handlers, 'POST', '/api/forum/queries', { text: 'Hi' }, { headers: { authorization: 'Bearer tok-unmapped' } });
  assert.equal(unmapped.status, 403);

  // Forged regNo/role/author/nested answers rejected.
  const forged = await invoke(
    handlers,
    'POST',
    '/api/forum/queries',
    { text: 'Valid text', regNo: 'ADMIN', role: 'Admin', author: 'Imposter', answers: { x: {} } },
    { headers: { authorization: 'Bearer tok-student' } }
  );
  assert.equal(forged.status, 400);

  // Student posts a valid query: public record omits regNo, audit records uid + regNo.
  const q1 = await invoke(
    handlers,
    'POST',
    '/api/forum/queries',
    { text: '  How do pointers work?  ' },
    { headers: { authorization: 'Bearer tok-student' } }
  );
  assert.equal(q1.status, 201);
  assert.equal(q1.body.query.regNo, undefined);
  assert.deepEqual(Object.keys(q1.body.query).sort(), ['author', 'role', 'text', 'timestamp']);
  assert.equal(q1.body.query.author, 'Alice Student');
  assert.equal(q1.body.query.role, 'Student');
  assert.equal(rtdb.db.cs_department_forum_audit.queries[q1.body.id].regNo, 'GVAZSCS901');
  assert.equal(rtdb.db.cs_department_forum_audit.queries[q1.body.id].uid, 'uid-stu-1');

  // Teacher with fallback regNo-as-name gets sanitized author ("Department Faculty") without leaking regNo!
  const a1 = await invoke(
    handlers,
    'POST',
    '/api/forum/answers',
    { queryId: 'legacyQ1', text: 'Reply to legacy question' },
    { headers: { authorization: 'Bearer tok-teacher' } }
  );
  assert.equal(a1.status, 201);
  assert.equal(a1.body.answer.author, 'Department Faculty');
  assert.equal(a1.body.answer.role, 'Teacher');
  assert.equal(a1.body.answer.regNo, undefined);
  assert.equal(rtdb.db.cs_department_forum_audit.answers.legacyQ1[a1.body.id].regNo, 'GVAZSCS902');
  assert.equal(sanitizeForumAuthor({ regNo: 'GVAZSCS111', name: 'gvazscs111', role: 'student' }), 'CS Student');

  // Concurrent student queries obey maxQueries=2 atomically (q1 already used 1 slot, so out of 4 concurrent only 1 succeeds, 3 hit 429).
  const burst = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      invoke(handlers, 'POST', '/api/forum/queries', { text: `Burst ${i}` }, { headers: { authorization: 'Bearer tok-student' } })
    )
  );
  assert.equal(burst.filter((r) => r.status === 201).length, 1);
  assert.equal(burst.filter((r) => r.status === 429).length, 3);

  // Orphan answer returns 404.
  const orphan = await invoke(
    handlers,
    'POST',
    '/api/forum/answers',
    { queryId: 'nonexistent-query', text: 'Orphan' },
    { headers: { authorization: 'Bearer tok-teacher' } }
  );
  assert.equal(orphan.status, 404);
});

test('Historical forum backup, dry-run, pagination, idempotency, verification, and rollback conflict detection', async () => {
  const rtdb = createInMemoryRtdb({
    cs_department_forum_queries_global: {
      qHist: {
        author: 'Historical Student',
        role: 'Student',
        text: 'Preserved historical question',
        timestamp: '12/9/2026, 10:00:00 AM',
        regNo: 'GVAZSCS005',
        answers: {
          aHist: {
            author: 'Historical Peer',
            role: 'Student',
            text: 'Preserved historical answer',
            timestamp: '12/9/2026, 10:05:00 AM',
            regNo: 'GVAZSCS006'
          }
        }
      },
      qHist2: {
        author: 'Historical Second',
        role: 'Student',
        text: 'Second historical question',
        timestamp: '12/9/2026, 10:10:00 AM',
        regNo: 'GVAZSCS007'
      },
      qHist3: {
        author: 'Historical Third',
        role: 'Student',
        text: 'Third historical question',
        timestamp: '12/9/2026, 10:15:00 AM',
        regNo: 'GVAZSCS008'
      }
    }
  });

  const backup = await createForumBackup(rtdb, { pageSize: 2 });
  assert.equal(backup.snapshot.qHist.regNo, 'GVAZSCS005');
  assert.equal(backup.totalQueries, 3);

  const dryRun = await scrubForumRecords(rtdb, { apply: false, pageSize: 2 });
  assert.equal(dryRun.pagesProcessed, 2);
  assert.equal(dryRun.totalQueries, 3);
  assert.equal(dryRun.queriesWithRegNo, 3);
  assert.equal(dryRun.answersWithRegNo, 1);
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.regNo, 'GVAZSCS005');

  const applied = await scrubForumRecords(rtdb, { apply: true, pageSize: 2 });
  assert.equal(applied.apply, true);
  assert.equal(applied.pagesProcessed, 2);
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.regNo, undefined);
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.text, 'Preserved historical question');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.answers.aHist.regNo, undefined);
  assert.equal(rtdb.db.cs_department_forum_audit.queries.qHist.regNo, 'GVAZSCS005');
  assert.equal(rtdb.db.cs_department_forum_audit.answers.qHist.aHist.regNo, 'GVAZSCS006');

  // Idempotent second run reports zero remaining regNo exposures.
  const secondPass = await scrubForumRecords(rtdb, { apply: true, pageSize: 2 });
  assert.equal(secondPass.queriesWithRegNo, 0);
  assert.equal(secondPass.answersWithRegNo, 0);

  const verified = await verifyForumMigration(rtdb, { pageSize: 2 });
  assert.equal(verified.clean, true);
  assert.equal(verified.remainingPublicRegNoQueries, 0);
  assert.equal(verified.remainingPublicRegNoAnswers, 0);
  assert.equal(verified.totalAuditedMissing, 0);

  // Post-backup records + concurrent admin edits/deletes trigger safe conflict handling on rollback.
  rtdb.db.cs_department_forum_queries_global.qPostBackup = {
    author: 'Post-Backup Student',
    role: 'Student',
    text: 'Created after backup',
    timestamp: '2026-12-09T11:00:00.000Z'
  };
  rtdb.db.cs_department_forum_audit.queries.qPostBackup = {
    uid: 'uid-post-backup',
    regNo: 'GVAZSCS777',
    author: 'Post-Backup Student',
    role: 'Student',
    createdAt: '2026-12-09T11:00:00.000Z',
    source: 'trusted-backend'
  };
  rtdb.db.cs_department_forum_queries_global.qHist.answers.aPostBackup = {
    author: 'Post-Backup Replier',
    role: 'Student',
    text: 'Reply created after backup',
    timestamp: '2026-12-09T11:05:00.000Z'
  };
  rtdb.db.cs_department_forum_queries_global.qHist2.text = 'Admin moderated text edit';
  delete rtdb.db.cs_department_forum_queries_global.qHist3;

  const rolledBack = await scrubForumRecords(rtdb, { apply: true, rollback: true, backup, pageSize: 2 });
  assert.equal(rolledBack.restoredQueries, 1);
  assert.equal(rolledBack.restoredAnswers, 1);
  assert.equal(rolledBack.skippedPostBackup, 2);
  assert.equal(rolledBack.deletedSinceBackup, 1);
  assert.equal(rolledBack.conflictCount, 2);
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.regNo, 'GVAZSCS005');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.answers.aHist.regNo, 'GVAZSCS006');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist2.regNo, undefined, 'edited query conflict skips overwrite');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist3, undefined, 'deleted query is never resurrected');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qPostBackup.regNo, undefined, 'post-backup query must not receive regNo on rollback');
  assert.equal(rtdb.db.cs_department_forum_queries_global.qHist.answers.aPostBackup.regNo, undefined, 'post-backup answer must not receive regNo on rollback');
});

test('Vercel /api proxy fails closed, filters routes, enforces proxy shared secret, and forwards client metadata', async () => {
  const prevUrl = process.env.PORTAL_BACKEND_URL;
  const prevSecret = process.env.PORTAL_PROXY_SHARED_SECRET;
  const origFetch = global.fetch;

  const runProxy = async ({ method = 'POST', url = '/api/auth/login', body = '{}', headers = {} }) => {
    const resHeaders = {};
    let bodyOut = '';
    const res = {
      statusCode: 200,
      setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
      end(chunk) { bodyOut = chunk ? String(chunk) : ''; }
    };
    const req = Readable.from(body ? [Buffer.from(body, 'utf8')] : []);
    req.method = method;
    req.url = url;
    req.headers = headers;
    await vercelApiProxy(req, res);
    return { status: res.statusCode, headers: resHeaders, body: bodyOut ? JSON.parse(bodyOut) : null };
  };

  try {
    delete process.env.PORTAL_BACKEND_URL;
    const unconfigured = await runProxy({});
    assert.equal(unconfigured.status, 503);

    process.env.PORTAL_BACKEND_URL = 'http://insecure.example.test';
    const insecureUrl = await runProxy({});
    assert.equal(insecureUrl.status, 503);

    process.env.PORTAL_BACKEND_URL = 'https://127.0.0.1:8443';
    assert.equal((await runProxy({})).status, 503);

    process.env.PORTAL_BACKEND_URL = 'https://staging-backend.invalid';
    process.env.PORTAL_PROXY_SHARED_SECRET = 'edge-proxy-secret-at-least-32-chars-long';
    assert.equal((await runProxy({ url: '/api/admin/secrets' })).status, 404);
    assert.equal((await runProxy({ method: 'GET', url: '/api/auth/login' })).status, 405);
    assert.equal((await runProxy({ method: 'GET', url: '/api/forum/queries' })).status, 405);

    const capturedFetch = [];
    global.fetch = async (target, init) => {
      capturedFetch.push({ target, init });
      return new Response(JSON.stringify({ customToken: 'edge-token' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '15' }
      });
    };

    const ok = await runProxy({
      body: JSON.stringify({ regNo: 'GVAZSCS901', password: 'SyntheticPassword1!' }),
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '198.51.100.1',
        'x-vercel-forwarded-for': '203.0.113.44'
      }
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.customToken, 'edge-token');
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(capturedFetch[0].init.headers['X-Portal-Proxy-Secret'], 'edge-proxy-secret-at-least-32-chars-long');
    assert.equal(capturedFetch[0].init.headers['X-Forwarded-For'], '203.0.113.44');

    const healthOk = await runProxy({ method: 'GET', url: '/api/health', body: '' });
    assert.equal(healthOk.status, 200);

    global.fetch = async () => { throw new Error('internal upstream socket stack leak'); };
    const upstreamErr = await runProxy({ body: JSON.stringify({ regNo: 'GVAZSCS901', password: 'x' }) });
    assert.equal(upstreamErr.status, 502);
    assert.equal(JSON.stringify(upstreamErr.body).includes('socket stack'), false);

    // Verify default canonical cloud origin matches csdept2026.vercel.app and proxy secret enforcement works.
    const cloudConfig = resolveBackendConfig({
      FIREBASE_PROJECT_ID: 'demo-cs-dept-local',
      FIREBASE_DATABASE_URL: 'https://demo-cs-dept-local.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'cloud-hmac-secret-at-least-32-characters-long',
      PORTAL_PROXY_SHARED_SECRET: 'edge-proxy-secret-at-least-32-chars-long'
    });
    assert.equal(cloudConfig.allowedOrigins.has('https://csdept2026.vercel.app'), true);
    assert.equal(cloudConfig.allowedOrigins.has('https://computer-science-main.vercel.app'), false);
    const rtdb = createInMemoryRtdb();
    const handlers = createPortalHandlers({ config: cloudConfig, rtdb });
    assert.equal((await invoke(handlers, 'GET', '/healthz')).status, 200);
    assert.equal((await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'x' })).status, 403);
    assert.equal((await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'x' }, {
      headers: { origin: 'https://computer-science-main.vercel.app' }
    })).status, 403);
  } finally {
    global.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.PORTAL_BACKEND_URL;
    else process.env.PORTAL_BACKEND_URL = prevUrl;
    if (prevSecret === undefined) delete process.env.PORTAL_PROXY_SHARED_SECRET;
    else process.env.PORTAL_PROXY_SHARED_SECRET = prevSecret;
  }
});

test('Broker provisioning utility creates salted scrypt verifiers and clears account lockouts safely', async () => {
  const config = makeTestEnv();
  const rtdb = createInMemoryRtdb({
    authUsers: { 'uid-1': { regNo: 'GVAZSCS910', name: 'Provisioned Student', role: 'student' } },
    globalStudentDB: { GVAZSCS910: { name: 'Provisioned Student', role: 'student', password: 'LegacyPassword!123' } },
    serverPrivate: {
      rateLimits: {
        loginAccounts: {
          [hmacKey(config.hmacSecret, 'login-acct', 'GVAZSCS910')]: { count: 3, lockedUntilMs: 999999999 }
        }
      }
    }
  });

  const dry = await provisionFromStudentDb(config, rtdb, { apply: false });
  assert.deepEqual(dry, { mode: 'dry-run', scannedRecords: 1, eligible: 1, provisioned: 0, skippedMissingUid: 0, skippedMissingPassword: 0 });

  const applied = await provisionFromStudentDb(config, rtdb, { apply: true, unlockAccount: true });
  assert.equal(applied.provisioned, 1);
  assert.equal(Object.keys(rtdb.db.serverPrivate.rateLimits.loginAccounts || {}).length, 0);

  const handlers = createPortalHandlers({ config, rtdb });
  const ok1 = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS910', password: 'LegacyPassword!123' });
  assert.equal(ok1.status, 200);

  await resetAccountCredentials(config, rtdb, { regNo: 'GVAZSCS910', newPassword: 'RotatedPassword!456', clearLockout: true });
  const oldFails = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS910', password: 'LegacyPassword!123' });
  assert.equal(oldFails.status, 401);
  const ok2 = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS910', password: 'RotatedPassword!456' });
  assert.equal(ok2.status, 200);
});

test('Disabled accounts are rejected identically at login AND blocked immediately on forum endpoints', async () => {
  const config = makeTestEnv();
  const tokens = new Map([['tok-disabled', { uid: 'uid-dis-1' }]]);
  const rtdb = createInMemoryRtdb({
    authUsers: { 'uid-dis-1': { regNo: 'GVAZSCS915', name: 'Disabled User', role: 'student' } }
  }, tokens);
  await provisionCredentialVerifier({ config, rtdb, regNo: 'GVAZSCS915', uid: 'uid-dis-1', password: 'ActivePass!1', disabled: true });

  const handlers = createPortalHandlers({ config, rtdb });
  const wrongUser = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS989', password: 'ActivePass!1' });
  const disabledLogin = await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS915', password: 'ActivePass!1' });
  assert.equal(disabledLogin.status, 401);
  assert.deepEqual(disabledLogin.body, wrongUser.body, 'disabled account must return same generic error as nonexistent user');

  const disabledForum = await invoke(
    handlers,
    'POST',
    '/api/forum/queries',
    { text: 'Attempt from disabled account' },
    { headers: { authorization: 'Bearer tok-disabled' } }
  );
  assert.equal(disabledForum.status, 403);
  assert.equal(disabledForum.body.error.code, 'auth/user-disabled');

  const malformed = await invoke(handlers, 'POST', '/api/auth/login', undefined, { headers: { 'content-type': 'application/json' } });
  // Empty stream parses as {} -> invalid credentials 401; malformed raw string checked below.
  assert.equal(malformed.status, 401);
});

test('Synthetic staging account provisioning generates CSPRNG passwords, forbids production, and cleans up safely', async () => {
  assert.throws(() => resolveProvisioningTarget({ FIREBASE_PROJECT_ID: 'cs-database-42dd0' }), /strictly forbidden/);

  const rtdb = createInMemoryRtdb();
  const env = {
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: 'demo-cs-dept-local'
  };
  let seq = 1;
  const created = await provisionSyntheticStagingAccounts({
    env,
    rtdb,
    createAuthUid: async () => `synth-uid-${seq++}`
  });

  assert.deepEqual(Object.keys(created.credentials).sort(), ['GVAZSCS995', 'GVAZSCS997', 'GVAZSCS998']);
  assert.notEqual(created.credentials.GVAZSCS998.password, created.credentials.GVAZSCS995.password);
  assert.notEqual(created.credentials.GVAZSCS995.password, created.credentials.GVAZSCS997.password);
  assert.equal(SYNTHETIC_ACCOUNTS.find((s) => s.regNo === 'GVAZSCS995').role, 'teacher');

  const handlers = createPortalHandlers({ config: created.config, rtdb });
  for (const [regNo, info] of Object.entries(created.credentials)) {
    const res = await invoke(handlers, 'POST', '/api/auth/login', { regNo, password: info.password });
    assert.equal(res.status, 200, `${regNo} login succeeds with provisioned CSPRNG password`);
  }

  const deletedUids = [];
  const cleaned = await cleanupSyntheticStagingAccounts({
    env,
    rtdb,
    deleteAuthUid: async (uid) => deletedUids.push(uid)
  });
  assert.equal(cleaned.deleted, 3);
  assert.equal(deletedUids.length, 3);
  assert.deepEqual(rtdb.db.authUsers, {});
  assert.deepEqual(rtdb.db.serverPrivate.authAccounts, {});
});

test('Isolated staging client builder rejects production hosts/project and patches staging bundle without modifying checked-in files', () => {
  assert.throws(() => validateStagingBuildConfig({
    STAGING_VERCEL_HOST: 'csdept2026.vercel.app',
    STAGING_FIREBASE_PROJECT_ID: 'gvc-cs-staging'
  }), /exact non-production hostname/);
  assert.throws(() => validateStagingBuildConfig({
    STAGING_VERCEL_HOST: 'gvc-cs-staging.vercel.app',
    STAGING_FIREBASE_PROJECT_ID: 'cs-database-42dd0',
    STAGING_FIREBASE_DATABASE_URL: 'https://gvc-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
    STAGING_FIREBASE_API_KEY: 'k', STAGING_FIREBASE_AUTH_DOMAIN: 'a', STAGING_FIREBASE_STORAGE_BUCKET: 's',
    STAGING_FIREBASE_MESSAGING_SENDER_ID: 'm', STAGING_FIREBASE_APP_ID: 'id'
  }), /dedicated non-production staging Firebase project/);

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'gvc-staging-test-'));
  try {
    const built = prepareStagingClient({
      outDir: tmpOut,
      env: {
        STAGING_VERCEL_HOST: 'gvc-cs-staging.vercel.app',
        STAGING_FIREBASE_PROJECT_ID: 'gvc-cs-staging',
        STAGING_FIREBASE_DATABASE_URL: 'https://gvc-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
        STAGING_FIREBASE_API_KEY: 'staging-web-key',
        STAGING_FIREBASE_AUTH_DOMAIN: 'gvc-cs-staging.firebaseapp.com',
        STAGING_FIREBASE_STORAGE_BUCKET: 'gvc-cs-staging.firebasestorage.app',
        STAGING_FIREBASE_MESSAGING_SENDER_ID: '999999999999',
        STAGING_FIREBASE_APP_ID: '1:999999999999:web:staging'
      }
    });
    assert.equal(built.stagingHost, 'gvc-cs-staging.vercel.app');
    const stagedSec = fs.readFileSync(path.join(tmpOut, 'security.js'), 'utf8');
    const stagedVercel = fs.readFileSync(path.join(tmpOut, 'vercel.json'), 'utf8');
    assert.ok(stagedSec.includes('gvc-cs-staging.vercel.app'));
    assert.ok(!stagedSec.includes('cs-database-42dd0'));
    assert.ok(stagedVercel.includes('https://gvc-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app'));
    assert.ok(!stagedVercel.includes('cs-database-42dd0-default-rtdb'));
    const parsedVercel = JSON.parse(stagedVercel);
    assert.equal(parsedVercel.rewrites, undefined);
    assert.equal(fs.existsSync(path.join(tmpOut, 'api', '[...path].js')), true);
    assert.equal(fs.existsSync(path.join(tmpOut, 'backend')), false);
    assert.equal(fs.existsSync(path.join(tmpOut, 'database.rules.json')), false);
    assert.equal(fs.existsSync(path.join(tmpOut, 'package.json')), false);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('Vercel /api proxy attaches X-Serverless-Authorization for private Cloud Run (WIF & SA JSON), preserves Firebase Authorization, caches tokens, and sanitizes upstream HTML errors', async () => {
  const { generateKeyPairSync } = require('node:crypto');
  const { Readable } = require('node:stream');
  const keys = ['PORTAL_BACKEND_URL', 'PORTAL_PROXY_SHARED_SECRET', 'PORTAL_CLOUD_RUN_INVOKER_MODE', 'GCP_WIF_PROVIDER', 'GCP_SERVICE_ACCOUNT_EMAIL', 'VERCEL_OIDC_TOKEN', 'PORTAL_CLOUD_RUN_INVOKER_SA_JSON'];
  const savedEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;

  const runProxy = async ({ method = 'POST', url = '/api/forum/queries', body = '{"text":"Q"}', headers = {} }) => {
    const resHeaders = {};
    let bodyOut = '';
    const res = {
      statusCode: 200,
      setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
      end(chunk) { bodyOut = chunk ? String(chunk) : ''; }
    };
    const req = Readable.from(body ? [Buffer.from(body, 'utf8')] : []);
    req.method = method;
    req.url = url;
    req.headers = headers;
    await vercelApiProxy(req, res);
    return { status: res.statusCode, headers: resHeaders, body: bodyOut ? JSON.parse(bodyOut) : null };
  };

  const makeJwt = (expOffsetSec = 3600) => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec })).toString('base64url');
    return `${header}.${payload}.sig`;
  };

  try {
    process.env.PORTAL_BACKEND_URL = 'https://staging-broker.run.app';
    process.env.PORTAL_PROXY_SHARED_SECRET = 'edge-proxy-secret-at-least-32-chars-long';

    // 1. Missing WIF credentials fails closed with 503 before calling Cloud Run.
    vercelApiProxy.__resetTokenCacheForTests();
    process.env.PORTAL_CLOUD_RUN_INVOKER_MODE = 'wif';
    delete process.env.GCP_WIF_PROVIDER;
    delete process.env.GCP_SERVICE_ACCOUNT_EMAIL;
    delete process.env.VERCEL_OIDC_TOKEN;
    let upstreamCalled = false;
    global.fetch = async () => { upstreamCalled = true; throw new Error('Should not reach fetch'); };
    const missingWif = await runProxy({});
    assert.equal(missingWif.status, 503);
    assert.equal(missingWif.body.error.code, 'backend-unconfigured');
    assert.equal(upstreamCalled, false);

    // 2. WIF exchanges Vercel OIDC -> STS -> IAM generateIdToken, sends X-Serverless-Authorization without overwriting Firebase Authorization, and caches token.
    vercelApiProxy.__resetTokenCacheForTests();
    process.env.GCP_WIF_PROVIDER = 'projects/12345/locations/global/workloadIdentityPools/vercel/providers/oidc';
    process.env.GCP_SERVICE_ACCOUNT_EMAIL = 'vercel-invoker@staging-proj.iam.gserviceaccount.com';
    const wifIdToken = makeJwt(3600);
    const fetchLog = [];
    global.fetch = async (target, init) => {
      fetchLog.push({ target: String(target), init });
      if (String(target) === 'https://sts.googleapis.com/v1/token') {
        return new Response(JSON.stringify({ access_token: 'sts-access-tok' }), { status: 200 });
      }
      if (String(target).includes(':generateIdToken')) {
        assert.equal(JSON.parse(init.body).audience, 'https://staging-broker.run.app');
        return new Response(JSON.stringify({ token: wifIdToken }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const firstForum = await runProxy({
      headers: {
        'x-vercel-oidc-token': 'vercel-hdr.vercel-payload.vercel-sig',
        authorization: 'Bearer firebase-student-id-token'
      }
    });
    assert.equal(firstForum.status, 200);
    assert.equal(fetchLog.length, 3);
    const backendCall1 = fetchLog[2];
    assert.equal(backendCall1.init.headers.Authorization, 'Bearer firebase-student-id-token');
    assert.equal(backendCall1.init.headers['X-Serverless-Authorization'], `Bearer ${wifIdToken}`);

    // Second call uses cached Cloud Run ID token (only 1 backend fetch).
    const secondForum = await runProxy({
      headers: {
        'x-vercel-oidc-token': 'vercel-hdr.vercel-payload.vercel-sig',
        authorization: 'Bearer firebase-student-id-token'
      }
    });
    assert.equal(secondForum.status, 200);
    assert.equal(fetchLog.length, 4);

    // 3. SA JSON mode signs RS256 assertion with target_audience and sanitizes upstream non-JSON Cloud Run 403 HTML.
    vercelApiProxy.__resetTokenCacheForTests();
    delete process.env.GCP_WIF_PROVIDER;
    delete process.env.GCP_SERVICE_ACCOUNT_EMAIL;
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.PORTAL_CLOUD_RUN_INVOKER_MODE = 'sa-json';
    process.env.PORTAL_CLOUD_RUN_INVOKER_SA_JSON = JSON.stringify({
      client_email: 'invoker-sa@staging-proj.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      token_uri: 'https://oauth2.googleapis.com/token'
    });
    const saIdToken = makeJwt(3600);
    const saCalls = [];
    global.fetch = async (target, init) => {
      saCalls.push({ target: String(target), init });
      if (String(target) === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(init.body);
        const assertion = params.get('assertion');
        const payload = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString('utf8'));
        assert.equal(payload.target_audience, 'https://staging-broker.run.app');
        assert.equal(payload.iss, 'invoker-sa@staging-proj.iam.gserviceaccount.com');
        return new Response(JSON.stringify({ id_token: saIdToken }), { status: 200 });
      }
      return new Response('<html><body>403 Forbidden from Cloud Run IAM</body></html>', { status: 403 });
    };

    const saUpstream403 = await runProxy({
      method: 'GET',
      url: '/api/health',
      body: '',
      headers: {
        'x-serverless-authorization': 'spoofed-client-header',
        authorization: 'Bearer should-not-reach-health'
      }
    });
    assert.equal(saUpstream403.status, 403);
    assert.equal(saUpstream403.body.error.code, 'backend-auth-unavailable');
    assert.equal(JSON.stringify(saUpstream403.body).includes('<html>'), false);
    assert.equal(saCalls[1].init.headers['X-Serverless-Authorization'], `Bearer ${saIdToken}`);
    assert.equal(saCalls[1].init.headers.Authorization, undefined, '/api/health must not forward Authorization');

    // 4. POST /api/auth/login must NOT forward caller Authorization (Firebase ID token) to broker.
    const loginCall = await runProxy({
      method: 'POST',
      url: '/api/auth/login',
      body: JSON.stringify({ regNo: 'GVAZSCS901', password: 'pw' }),
      headers: { authorization: 'Bearer caller-firebase-token-must-be-stripped' }
    });
    assert.equal(loginCall.status, 403);
    assert.equal(saCalls[2].init.headers.Authorization, undefined, '/api/auth/login must strip Authorization');

    // 5. Reject non-Google token_uri in SA JSON to prevent JWT assertion exfiltration.
    vercelApiProxy.__resetTokenCacheForTests();
    process.env.PORTAL_CLOUD_RUN_INVOKER_SA_JSON = JSON.stringify({
      client_email: 'invoker-sa@staging-proj.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      token_uri: 'https://evil.example.invalid/token'
    });
    const badTokenUri = await runProxy({ method: 'GET', url: '/api/health', body: '' });
    assert.equal(badTokenUri.status, 503);
    assert.equal(badTokenUri.body.error.code, 'backend-unconfigured');
  } finally {
    vercelApiProxy.__resetTokenCacheForTests();
    global.fetch = origFetch;
    for (const k of keys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});

test('Vercel /api proxy handles malformed OIDC, failed STS/IAM, expired/wrong-aud tokens, concurrent cold starts, and cross-audience cache isolation', async () => {
  const { Readable } = require('node:stream');
  const keys = ['PORTAL_BACKEND_URL', 'PORTAL_PROXY_SHARED_SECRET', 'PORTAL_CLOUD_RUN_INVOKER_MODE', 'GCP_WIF_PROVIDER', 'GCP_SERVICE_ACCOUNT_EMAIL', 'VERCEL_OIDC_TOKEN'];
  const savedEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const origFetch = global.fetch;

  const runProxy = async (url = '/api/health') => {
    let bodyOut = '';
    const res = {
      statusCode: 200,
      setHeader() {},
      end(chunk) { bodyOut = chunk ? String(chunk) : ''; }
    };
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = url;
    req.headers = { 'x-vercel-oidc-token': process.env.TEST_OIDC_HEADER || 'a.b.c' };
    await vercelApiProxy(req, res);
    return { status: res.statusCode, body: bodyOut ? JSON.parse(bodyOut) : null };
  };

  const makeAudienceJwt = (expOffsetSec, aud) => {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec, aud })).toString('base64url');
    return `${header}.${payload}.sig`;
  };

  try {
    process.env.PORTAL_BACKEND_URL = 'https://service-a.run.app';
    process.env.PORTAL_PROXY_SHARED_SECRET = 'edge-proxy-secret-at-least-32-chars-long';
    process.env.PORTAL_CLOUD_RUN_INVOKER_MODE = 'wif';
    process.env.GCP_WIF_PROVIDER = 'projects/123456/locations/global/workloadIdentityPools/vercel-pool/providers/vercel-oidc';
    process.env.GCP_SERVICE_ACCOUNT_EMAIL = 'vercel-invoker@staging-proj.iam.gserviceaccount.com';

    // Invalid WIF provider path fails closed before network calls.
    vercelApiProxy.__resetTokenCacheForTests();
    const savedProvider = process.env.GCP_WIF_PROVIDER;
    process.env.GCP_WIF_PROVIDER = 'invalid/../provider';
    let networkCalled = false;
    global.fetch = async () => { networkCalled = true; throw new Error('unexpected'); };
    assert.equal((await runProxy()).status, 503);
    assert.equal(networkCalled, false);
    process.env.GCP_WIF_PROVIDER = savedProvider;

    // Malformed OIDC JWT fails closed before calling STS.
    process.env.TEST_OIDC_HEADER = 'not-a-jwt';
    const malformedOidc = await runProxy();
    assert.equal(malformedOidc.status, 503);
    assert.equal(malformedOidc.body.error.code, 'backend-auth-unavailable');
    assert.equal(networkCalled, false);
    delete process.env.TEST_OIDC_HEADER;

    // Failed STS exchange -> 503 backend-auth-unavailable.
    vercelApiProxy.__resetTokenCacheForTests();
    global.fetch = async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    const stsFail = await runProxy();
    assert.equal(stsFail.status, 503);
    assert.equal(stsFail.body.error.code, 'backend-auth-unavailable');

    // Failed IAM generateIdToken -> 503 backend-auth-unavailable.
    vercelApiProxy.__resetTokenCacheForTests();
    global.fetch = async (target) => {
      if (String(target).includes('sts.googleapis.com')) {
        return new Response(JSON.stringify({ access_token: 'sts-ok' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: 'PERMISSION_DENIED' } }), { status: 403 });
    };
    assert.equal((await runProxy()).status, 503);

    // Already-expired ID token and wrong-audience ID token both fail closed.
    for (const badToken of [makeAudienceJwt(-10, 'https://service-a.run.app'), makeAudienceJwt(3600, 'https://other-service.run.app')]) {
      vercelApiProxy.__resetTokenCacheForTests();
      global.fetch = async (target) => {
        if (String(target).includes('sts.googleapis.com')) return new Response(JSON.stringify({ access_token: 'sts-ok' }), { status: 200 });
        if (String(target).includes(':generateIdToken')) return new Response(JSON.stringify({ token: badToken }), { status: 200 });
        throw new Error('Must not invoke backend with bad token');
      };
      assert.equal((await runProxy()).status, 503);
    }

    // Concurrent cold-start requests coalesce to ONE STS + IAM token mint; short-TTL token refreshes pre-expiry; new backend URL isolates cache.
    vercelApiProxy.__resetTokenCacheForTests();
    let stsCount = 0;
    let iamCount = 0;
    let nextTtlSec = 30; // <60s buffer: used by concurrent batch, then pre-expiry check forces refresh on subsequent serial call
    global.fetch = async (target, init) => {
      const url = String(target);
      if (url.includes('sts.googleapis.com')) {
        stsCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return new Response(JSON.stringify({ access_token: 'sts-ok' }), { status: 200 });
      }
      if (url.includes(':generateIdToken')) {
        iamCount += 1;
        const body = JSON.parse(init.body);
        return new Response(JSON.stringify({ token: makeAudienceJwt(nextTtlSec, body.audience) }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const burst = await Promise.all([runProxy(), runProxy(), runProxy()]);
    assert.deepEqual(burst.map((r) => r.status), [200, 200, 200]);
    assert.equal(stsCount, 1);
    assert.equal(iamCount, 1);

    // Next call refreshes because 30s < 60s expiry window.
    nextTtlSec = 3600;
    assert.equal((await runProxy()).status, 200);
    assert.equal(iamCount, 2);

    // Subsequent call on same audience hits cache.
    assert.equal((await runProxy()).status, 200);
    assert.equal(iamCount, 2);

    // Changing PORTAL_BACKEND_URL mints a separate audience token instead of crossing audiences.
    process.env.PORTAL_BACKEND_URL = 'https://service-b.run.app';
    assert.equal((await runProxy()).status, 200);
    assert.equal(iamCount, 3);
  } finally {
    delete process.env.TEST_OIDC_HEADER;
    vercelApiProxy.__resetTokenCacheForTests();
    global.fetch = origFetch;
    for (const k of keys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }
});

test('Local staging mode enforces grace-valley-cs-staging isolation, loopback binding, Admin ADC validation, and local staging server patching', async () => {
  const vm = require('node:vm');
  const { generateKeyPairSync } = require('node:crypto');
  const ROOT_DIR = path.resolve(__dirname, '..');
  const { inspectCredentialSource, createFirebaseAdminClient } = require('../backend/firebase-admin.cjs');
  const {
    resolveStagingWebConfig,
    buildLocalStagingCsp,
    patchSecurityForLocalStaging,
    createLocalStagingHandler
  } = require('../scripts/local-staging-dev-server.cjs');

  const validEnv = {
    LOCAL_STAGING_MODE: 'true',
    FIREBASE_PROJECT_ID: 'grace-valley-cs-staging',
    FIREBASE_DATABASE_URL: 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
    AUTH_RATE_LIMIT_HMAC_SECRET: 'staging-only-hmac-secret-at-least-32-bytes',
    HOST: '127.0.0.1',
    ALLOWED_CORS_ORIGINS: 'http://127.0.0.1:5500'
  };

  const cfg = resolveBackendConfig(validEnv);
  assert.equal(cfg.mode, 'local-staging');
  assert.equal(cfg.projectId, 'grace-valley-cs-staging');
  assert.equal(cfg.databaseUrl, 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app');
  assert.equal(cfg.bindHost, '127.0.0.1');

  assert.throws(() => resolveBackendConfig({ ...validEnv, FIREBASE_PROJECT_ID: 'cs-database-42dd0' }), /forbidden/i);
  assert.throws(() => resolveBackendConfig({ ...validEnv, FIREBASE_DATABASE_URL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app' }), /forbidden/i);
  assert.throws(() => resolveBackendConfig({ ...validEnv, FIREBASE_PROJECT_ID: 'other-project' }), /grace-valley-cs-staging/);
  assert.throws(() => resolveBackendConfig({ ...validEnv, HOST: '0.0.0.0' }), /127\.0\.0\.1/);
  assert.throws(() => resolveBackendConfig({ ...validEnv, ALLOWED_CORS_ORIGINS: 'https://csdept2026.vercel.app' }), /exact http:\/\/127\.0\.0\.1/);
  assert.throws(() => resolveBackendConfig({ ...validEnv, FIREBASE_EMULATOR_MODE: 'true' }), /cannot both/);

  assert.throws(() => inspectCredentialSource(cfg, { APPDATA: path.join(os.tmpdir(), 'missing-adc-dir') }), /missing/i);

  const tmpCredDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gvc-staging-cred-'));
  try {
    const prodCredFile = path.join(tmpCredDir, 'prod-sa.json');
    fs.writeFileSync(prodCredFile, JSON.stringify({ type: 'service_account', project_id: 'cs-database-42dd0' }));
    assert.throws(() => inspectCredentialSource({ ...cfg, credentialsPath: prodCredFile }, {}), /forbidden/i);

    const insideRepoCred = path.join(ROOT_DIR, 'temp-sa-forbidden-test.json');
    fs.writeFileSync(insideRepoCred, JSON.stringify({ type: 'service_account', project_id: 'grace-valley-cs-staging' }));
    try {
      assert.throws(() => inspectCredentialSource({ ...cfg, credentialsPath: insideRepoCred }, {}), /outside the repository/);
    } finally {
      fs.unlinkSync(insideRepoCred);
    }

    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const stagingCredFile = path.join(tmpCredDir, 'staging-sa.json');
    fs.writeFileSync(stagingCredFile, JSON.stringify({
      type: 'service_account',
      project_id: 'grace-valley-cs-staging',
      client_email: 'staging-broker@grace-valley-cs-staging.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    }));
    const inspected = inspectCredentialSource({ ...cfg, credentialsPath: stagingCredFile }, {});
    assert.equal(inspected.kind, 'file-cert');

    const adminClient = createFirebaseAdminClient({ ...cfg, credentialsPath: stagingCredFile });
    assert.equal(adminClient.credentialKind, 'file-cert');
    const signedCustom = await adminClient.createCustomToken('synth-admin-uid');
    assert.equal(signedCustom.split('.').length, 3);
    await adminClient.close();
  } finally {
    fs.rmSync(tmpCredDir, { recursive: true, force: true });
  }

  // Test local-staging dev server patching and static blocks without modifying root files.
  const webConfig = resolveStagingWebConfig({});
  assert.equal(webConfig.projectId, 'grace-valley-cs-staging');
  const patchedSec = patchSecurityForLocalStaging(fs.readFileSync(path.join(ROOT_DIR, 'security.js'), 'utf8'), webConfig);
  assert.doesNotThrow(() => new vm.Script(patchedSec));
  assert.ok(patchedSec.includes('grace-valley-cs-staging'));
  assert.ok(!patchedSec.includes('cs-database-42dd0'));

  const vercelJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'vercel.json'), 'utf8'));
  const stagingCsp = buildLocalStagingCsp(vercelJson, { port: 5500, host: '127.0.0.1' });
  assert.ok(stagingCsp.includes('https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app'));
  assert.ok(!stagingCsp.includes('cs-database-42dd0'));

  const rtdbMock = createInMemoryRtdb();
  const createdAuthUsers = [];
  const deletedAuthUsers = [];
  rtdbMock.createAuthUser = async (props) => {
    const uid = `staging-uid-${createdAuthUsers.length + 1}`;
    createdAuthUsers.push({ uid, ...props });
    return { uid };
  };
  rtdbMock.deleteAuthUser = async (uid) => { deletedAuthUsers.push(uid); };

  const seeded = await provisionSyntheticStagingAccounts({ env: validEnv, rtdb: rtdbMock });
  assert.deepEqual(Object.keys(seeded.credentials).sort(), ['GVAZSCS995', 'GVAZSCS997', 'GVAZSCS998']);
  assert.equal(createdAuthUsers.length, 3);
  assert.equal(createdAuthUsers[0].email.endsWith('@grace-valley-cs-staging.firebaseapp.com'), true);

  const mockApp = createPortalHandlers({ config: cfg, rtdb: rtdbMock });
  assert.throws(() => createLocalStagingHandler({ host: '0.0.0.0', backendOverride: mockApp }), /127\.0\.0\.1/);
  const { handleRequest } = createLocalStagingHandler({ port: 5500, host: '127.0.0.1', backendOverride: mockApp });
  const dispatch = (reqPath, headers = { host: '127.0.0.1:5500' }) => new Promise((resolve) => {
    const chunks = [];
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = reqPath;
    req.headers = headers;
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(code, hdrs = {}) { this.statusCode = code; Object.assign(this.headers, hdrs); },
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(data) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
        resolve({ status: this.statusCode, headers: this.headers, body: Buffer.concat(chunks).toString('utf8') });
      }
    };
    handleRequest(req, res);
  });

  try {
    const healthRes = await dispatch('/api/health');
    assert.equal(healthRes.status, 200);
    assert.equal(JSON.parse(healthRes.body).mode, 'local-staging');

    const badHostApi = await dispatch('/api/health', { host: 'evil.example' });
    assert.equal(badHostApi.status, 403);
    assert.equal(JSON.parse(badHostApi.body).error.code, 'host/invalid-host');

    const badHostStatic = await dispatch('/security.js', { host: 'localhost:5500' });
    assert.equal(badHostStatic.status, 403);

    const secRes = await dispatch('/security.js');
    assert.equal(secRes.status, 200);
    assert.ok(secRes.body.includes('grace-valley-cs-staging'));
    assert.ok(!secRes.body.includes('cs-database-42dd0'));

    const blockedBackendRes = await dispatch('/backend/config.cjs');
    assert.equal(blockedBackendRes.status, 404);
  } finally {
    const cleaned = await cleanupSyntheticStagingAccounts({ env: validEnv, rtdb: rtdbMock });
    assert.equal(cleaned.deleted, 3);
    assert.equal(deletedAuthUsers.length, 3);
  }
});

test('REST client GOOGLE_APPLICATION_CREDENTIALS loader, Identity Toolkit REST Auth helpers, and selective staging cleanup', async () => {
  const { generateKeyPairSync } = require('node:crypto');
  const { createFirebaseRestClient } = require('../backend/firebase-rest.cjs');
  const origFetch = global.fetch;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gvc-rest-cred-'));
  try {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const saPath = path.join(tmpDir, 'staging-service-account.json');
    fs.writeFileSync(saPath, JSON.stringify({
      type: 'service_account',
      project_id: 'grace-valley-cs-staging',
      client_email: 'staging-local@grace-valley-cs-staging.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' })
    }));

    const cfgWithSa = resolveBackendConfig({
      LOCAL_STAGING_MODE: 'true',
      FIREBASE_PROJECT_ID: 'grace-valley-cs-staging',
      FIREBASE_DATABASE_URL: 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'staging-only-hmac-secret-at-least-32-bytes',
      GOOGLE_APPLICATION_CREDENTIALS: saPath
    });
    assert.equal(cfgWithSa.credentialsPath, path.resolve(saPath));
    assert.equal(cfgWithSa.serviceAccountJson.project_id, 'grace-valley-cs-staging');

    // Non-service-account JSON rejected cleanly.
    const nonSaPath = path.join(tmpDir, 'adc-user.json');
    fs.writeFileSync(nonSaPath, JSON.stringify({ type: 'authorized_user', client_id: 'x' }));
    assert.throws(() => resolveBackendConfig({
      LOCAL_STAGING_MODE: 'true',
      FIREBASE_PROJECT_ID: 'grace-valley-cs-staging',
      FIREBASE_DATABASE_URL: 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'staging-only-hmac-secret-at-least-32-bytes',
      GOOGLE_APPLICATION_CREDENTIALS: nonSaPath
    }), /service_account/);

    // Missing credentials in local-staging fail closed inside createFirebaseRestClient.
    const cfgNoCred = resolveBackendConfig({
      LOCAL_STAGING_MODE: 'true',
      FIREBASE_PROJECT_ID: 'grace-valley-cs-staging',
      FIREBASE_DATABASE_URL: 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'staging-only-hmac-secret-at-least-32-bytes'
    });
    assert.throws(() => createFirebaseRestClient(cfgNoCred), /Staging service account credentials are required/);

    const restClient = createFirebaseRestClient(cfgWithSa);
    const idToolkitCalls = [];
    global.fetch = async (target, init) => {
      const url = String(target);
      idToolkitCalls.push({ url, init });
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'oauth-admin-access-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.endsWith('/accounts:lookup')) {
        return new Response(JSON.stringify({ users: [] }), { status: 200 });
      }
      if (url.endsWith('/accounts')) {
        assert.equal(init.headers.Authorization, 'Bearer oauth-admin-access-token');
        assert.equal(url.includes('key='), false, 'Identity Toolkit Admin REST must never pass Web API keys');
        return new Response(JSON.stringify({ localId: 'rest-created-uid', email: JSON.parse(init.body).email }), { status: 200 });
      }
      if (url.endsWith('/accounts:delete')) {
        assert.equal(init.headers.Authorization, 'Bearer oauth-admin-access-token');
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const existing = await restClient.lookupAuthUserByEmail('gvazscs998@grace-valley-cs-staging.firebaseapp.com');
    assert.equal(existing, null);
    const created = await restClient.createAuthUser({
      email: 'gvazscs998@grace-valley-cs-staging.firebaseapp.com',
      password: 'Synth-Password-123!',
      displayName: 'Synthetic Staging Student'
    });
    assert.equal(created.uid, 'rest-created-uid');
    await restClient.deleteAuthUser('rest-created-uid');
    assert.equal(idToolkitCalls.length, 4);

    // Partial failure rollback & selective cleanup preserve non-fixture accounts.
    const dbState = {
      authUsers: {
        'non-fixture-uid': { regNo: 'GVAZSCS001', name: 'Protected Staging User', role: 'student' }
      },
      globalStudentDB: {
        GVAZSCS001: { name: 'Protected Staging User', role: 'student' }
      },
      serverPrivate: { authAccounts: {} }
    };
    const deletedLog = [];
    const partialRtdb = {
      async rtdbGet(p) {
        const parts = p.split('/').filter(Boolean);
        let cur = dbState;
        for (const part of parts) cur = cur ? cur[part] : undefined;
        return cur === undefined ? null : cur;
      },
      async rtdbPut(p, v) {
        if (p === 'globalStudentDB/GVAZSCS995') throw new Error('Simulated partial RTDB failure');
        const parts = p.split('/').filter(Boolean);
        let cur = dbState;
        for (let i = 0; i < parts.length - 1; i += 1) cur = cur[parts[i]] ||= {};
        cur[parts[parts.length - 1]] = v;
      },
      async rtdbDelete(p) {
        deletedLog.push(p);
        const parts = p.split('/').filter(Boolean);
        let cur = dbState;
        for (let i = 0; i < parts.length - 1; i += 1) cur = cur ? cur[parts[i]] : undefined;
        if (cur) delete cur[parts[parts.length - 1]];
      },
      async lookupAuthUserByEmail() { return null; },
      async createAuthUser(props) { return { uid: `uid-${props.email.split('@')[0]}` }; },
      async deleteAuthUser(uid) { deletedLog.push(`auth:${uid}`); }
    };
    await assert.rejects(() => provisionSyntheticStagingAccounts({ env: cfgWithSa ? {
      LOCAL_STAGING_MODE: 'true',
      FIREBASE_PROJECT_ID: 'grace-valley-cs-staging',
      FIREBASE_DATABASE_URL: 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'staging-only-hmac-secret-at-least-32-bytes',
      GOOGLE_APPLICATION_CREDENTIALS: saPath
    } : {}, rtdb: partialRtdb }), /Simulated partial RTDB failure/);

    assert.equal(Boolean(dbState.authUsers['non-fixture-uid']), true, 'non-fixture authUsers entry must remain intact');
    assert.equal(Boolean(dbState.globalStudentDB.GVAZSCS001), true, 'non-fixture globalStudentDB entry must remain intact');
    assert.equal(Object.keys(dbState.authUsers).length, 1, 'partial failure must roll back all created synthetic authUsers');
    assert.ok(deletedLog.includes('auth:uid-gvazscs998'), 'partial failure must delete rolled-back synthetic Auth UID');
  } finally {
    global.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
