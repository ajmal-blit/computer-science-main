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
const vercelApiProxy = require('../api/[...path].js');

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

    process.env.PORTAL_BACKEND_URL = 'https://staging-backend.invalid';
    process.env.PORTAL_PROXY_SHARED_SECRET = 'edge-proxy-secret-at-least-32-chars-long';
    assert.equal((await runProxy({ url: '/api/admin/secrets' })).status, 404);
    assert.equal((await runProxy({ method: 'GET', url: '/api/auth/login' })).status, 405);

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
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.44' }
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.customToken, 'edge-token');
    assert.equal(ok.headers['cache-control'], 'no-store');
    assert.equal(capturedFetch[0].init.headers['X-Portal-Proxy-Secret'], 'edge-proxy-secret-at-least-32-chars-long');
    assert.equal(capturedFetch[0].init.headers['X-Forwarded-For'], '203.0.113.44');

    // Verify backend handlers reject direct calls missing X-Portal-Proxy-Secret while allowing /healthz.
    const cloudConfig = resolveBackendConfig({
      FIREBASE_PROJECT_ID: 'demo-cs-dept-local',
      FIREBASE_DATABASE_URL: 'https://demo-cs-dept-local.firebasedatabase.app',
      AUTH_RATE_LIMIT_HMAC_SECRET: 'cloud-hmac-secret-at-least-32-characters-long',
      PORTAL_PROXY_SHARED_SECRET: 'edge-proxy-secret-at-least-32-chars-long'
    });
    const rtdb = createInMemoryRtdb();
    const handlers = createPortalHandlers({ config: cloudConfig, rtdb });
    assert.equal((await invoke(handlers, 'GET', '/healthz')).status, 200);
    assert.equal((await invoke(handlers, 'POST', '/api/auth/login', { regNo: 'GVAZSCS901', password: 'x' })).status, 403);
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
