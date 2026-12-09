'use strict';

function activePendingCount(pendingMap, nowMs) {
  if (!pendingMap || typeof pendingMap !== 'object') return 0;
  let active = 0;
  for (const exp of Object.values(pendingMap)) {
    if (Number(exp) > nowMs) active += 1;
  }
  return active;
}

function prunePending(pendingMap, nowMs) {
  const next = {};
  if (!pendingMap || typeof pendingMap !== 'object') return next;
  for (const [id, exp] of Object.entries(pendingMap)) {
    if (Number(exp) > nowMs) next[id] = Number(exp);
  }
  return next;
}

function normalizeBucketState(raw, nowMs, windowMs) {
  if (!raw || typeof raw !== 'object') {
    return { count: 0, queryCount: 0, pending: {}, windowStartMs: nowMs, lockedUntilMs: 0, expiresAtMs: nowMs + windowMs };
  }
  const lockedUntilMs = Number(raw.lockedUntilMs) || 0;
  const windowStartMs = Number(raw.windowStartMs) || 0;
  const expiresAtMs = Number(raw.expiresAtMs) || (windowStartMs + windowMs);
  const windowExpired = nowMs >= windowStartMs + windowMs && nowMs >= lockedUntilMs;
  if (windowExpired || (nowMs >= expiresAtMs && nowMs >= lockedUntilMs)) {
    return { count: 0, queryCount: 0, pending: {}, windowStartMs: nowMs, lockedUntilMs: 0, expiresAtMs: nowMs + windowMs };
  }
  return {
    count: Math.max(0, Number(raw.count) || 0),
    queryCount: Math.max(0, Number(raw.queryCount) || 0),
    pending: prunePending(raw.pending, nowMs),
    windowStartMs,
    lockedUntilMs,
    expiresAtMs
  };
}

async function reserveAttemptSlot(rtdb, pathName, slotId, { nowMs, windowMs, maxAttempts, leaseMs = 10_000 }) {
  let allowed = false;
  let retryAfterSec = 0;
  await rtdb.rtdbCasTransaction(pathName, (raw) => {
    const state = normalizeBucketState(raw, nowMs, windowMs);
    if (state.lockedUntilMs > nowMs) {
      allowed = false;
      retryAfterSec = Math.max(1, Math.ceil((state.lockedUntilMs - nowMs) / 1000));
      return undefined;
    }
    const inFlight = activePendingCount(state.pending, nowMs);
    if (state.count + inFlight >= maxAttempts && nowMs < state.windowStartMs + windowMs) {
      allowed = false;
      retryAfterSec = Math.max(1, Math.ceil((state.windowStartMs + windowMs - nowMs) / 1000));
      return undefined;
    }
    allowed = true;
    retryAfterSec = 0;
    const nextPending = { ...state.pending, [slotId]: nowMs + leaseMs };
    return {
      count: state.count,
      pending: nextPending,
      windowStartMs: state.windowStartMs,
      lockedUntilMs: state.lockedUntilMs,
      expiresAtMs: Math.max(state.expiresAtMs, nowMs + leaseMs)
    };
  });
  return { allowed, retryAfterSec };
}

async function releasePendingSlot(rtdb, pathName, slotId, nowMs, windowMs) {
  await rtdb.rtdbCasTransaction(pathName, (raw) => {
    if (!raw || typeof raw !== 'object') return undefined;
    const state = normalizeBucketState(raw, nowMs, windowMs);
    const nextPending = { ...state.pending };
    delete nextPending[slotId];
    return {
      count: state.count,
      pending: nextPending,
      windowStartMs: state.windowStartMs,
      lockedUntilMs: state.lockedUntilMs,
      expiresAtMs: state.expiresAtMs
    };
  });
}

async function recordFailureAttempt(rtdb, pathName, { nowMs, windowMs, maxFailures, lockMs, slotId = null }) {
  const result = await rtdb.rtdbCasTransaction(pathName, (raw) => {
    const state = normalizeBucketState(raw, nowMs, windowMs);
    const nextPending = { ...state.pending };
    if (slotId) delete nextPending[slotId];
    const nextCount = state.count + 1;
    const lockedUntilMs = nextCount >= maxFailures ? Math.max(state.lockedUntilMs, nowMs + lockMs) : state.lockedUntilMs;
    const expiresAtMs = Math.max(state.windowStartMs + windowMs, lockedUntilMs) + windowMs;
    return {
      count: nextCount,
      pending: nextPending,
      windowStartMs: state.windowStartMs,
      lockedUntilMs,
      expiresAtMs
    };
  });
  return result.value;
}

async function isRateLimited(rtdb, pathName, nowMs, windowMs, maxCount) {
  const raw = await rtdb.rtdbGet(pathName);
  const state = normalizeBucketState(raw, nowMs, windowMs);
  if (state.lockedUntilMs > nowMs) {
    return { limited: true, retryAfterSec: Math.max(1, Math.ceil((state.lockedUntilMs - nowMs) / 1000)) };
  }
  if (state.count >= maxCount && nowMs < state.windowStartMs + windowMs) {
    return { limited: true, retryAfterSec: Math.max(1, Math.ceil((state.windowStartMs + windowMs - nowMs) / 1000)) };
  }
  return { limited: false, retryAfterSec: 0 };
}

async function consumeForumQuota(rtdb, pathName, { nowMs, windowMs, maxPosts, maxQueries, isQuery }) {
  let allowed = false;
  let retryAfterSec = 0;
  await rtdb.rtdbCasTransaction(pathName, (raw) => {
    const state = normalizeBucketState(raw, nowMs, windowMs);
    const postBlocked = state.count >= maxPosts;
    const queryBlocked = isQuery && state.queryCount >= maxQueries;
    if (postBlocked || queryBlocked) {
      allowed = false;
      retryAfterSec = Math.max(1, Math.ceil((state.windowStartMs + windowMs - nowMs) / 1000));
      return undefined;
    }
    allowed = true;
    retryAfterSec = 0;
    return {
      count: state.count + 1,
      queryCount: state.queryCount + (isQuery ? 1 : 0),
      windowStartMs: state.windowStartMs,
      lockedUntilMs: 0,
      expiresAtMs: state.windowStartMs + windowMs
    };
  });
  return { allowed, retryAfterSec };
}

async function clearBucket(rtdb, pathName) {
  await rtdb.rtdbDelete(pathName);
}

async function cleanupExpiredBuckets(rtdb, rootPath, nowMs, maxDeletes = 25) {
  const entries = await rtdb.rtdbGet(rootPath);
  if (!entries || typeof entries !== 'object') return 0;
  let deleted = 0;
  for (const [key, value] of Object.entries(entries)) {
    if (deleted >= maxDeletes) break;
    const expiresAt = Number(value && value.expiresAtMs) || 0;
    const lockedUntil = Number(value && value.lockedUntilMs) || 0;
    const activePending = activePendingCount(value && value.pending, nowMs);
    if (expiresAt > 0 && nowMs >= expiresAt && nowMs >= lockedUntil && activePending === 0) {
      await rtdb.rtdbDelete(`${rootPath}/${key}`);
      deleted += 1;
    }
  }
  return deleted;
}

module.exports = {
  normalizeBucketState,
  isRateLimited,
  reserveAttemptSlot,
  releasePendingSlot,
  recordFailureAttempt,
  consumeForumQuota,
  clearBucket,
  cleanupExpiredBuckets
};
