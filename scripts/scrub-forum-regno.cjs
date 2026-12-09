#!/usr/bin/env node
'use strict';

/*
 * Emulator-only historical forum privacy migration, backup, verification, and rollback utility.
 * Uses shallow key listing + bounded pagination, concurrent-safe RTDB ETag CAS writes,
 * conflict detection, and post-backup record protection.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  resolveMigrationEnvironment,
  validateMigrationOptions
} = require('./firebase-env-safety.cjs');
const { resolveBackendConfig } = require('../backend/config.cjs');
const { createFirebaseRestClient } = require('../backend/firebase-rest.cjs');

const DEFAULT_PAGE_SIZE = 50;

async function listForumQueryKeys(rtdb) {
  const shallow = await rtdb.rtdbGet('cs_department_forum_queries_global', { shallow: 'true' });
  if (!shallow || typeof shallow !== 'object') return [];
  return Object.keys(shallow).sort();
}

function chunkKeys(keys, pageSize = DEFAULT_PAGE_SIZE) {
  const size = Math.max(1, Math.floor(Number(pageSize) || DEFAULT_PAGE_SIZE));
  const pages = [];
  for (let i = 0; i < keys.length; i += size) {
    pages.push(keys.slice(i, i + size));
  }
  return pages;
}

async function createForumBackup(rtdb, { pageSize = DEFAULT_PAGE_SIZE } = {}) {
  const keys = await listForumQueryKeys(rtdb);
  const snapshot = {};
  let totalAnswers = 0;
  for (const batch of chunkKeys(keys, pageSize)) {
    const records = await Promise.all(
      batch.map((queryId) => rtdb.rtdbGet(`cs_department_forum_queries_global/${queryId}`))
    );
    batch.forEach((queryId, idx) => {
      const record = records[idx];
      if (record && typeof record === 'object') {
        snapshot[queryId] = record;
        if (record.answers && typeof record.answers === 'object') {
          totalAnswers += Object.keys(record.answers).length;
        }
      }
    });
  }
  return {
    version: 2,
    createdAt: new Date().toISOString(),
    totalQueries: Object.keys(snapshot).length,
    totalAnswers,
    snapshot
  };
}

async function verifyForumMigration(rtdb, { pageSize = DEFAULT_PAGE_SIZE } = {}) {
  const keys = await listForumQueryKeys(rtdb);
  let remainingPublicRegNoQueries = 0;
  let remainingPublicRegNoAnswers = 0;
  let totalAuditedMissing = 0;

  for (const batch of chunkKeys(keys, pageSize)) {
    const [queries, audits] = await Promise.all([
      Promise.all(batch.map((qId) => rtdb.rtdbGet(`cs_department_forum_queries_global/${qId}`))),
      Promise.all(batch.map((qId) => rtdb.rtdbGet(`cs_department_forum_audit/queries/${qId}`)))
    ]);
    for (let i = 0; i < batch.length; i += 1) {
      const query = queries[i];
      if (!query || typeof query !== 'object') continue;
      if (query.regNo !== undefined) remainingPublicRegNoQueries += 1;
      if (!audits[i]) totalAuditedMissing += 1;
      const answers = query.answers && typeof query.answers === 'object' ? query.answers : {};
      for (const ans of Object.values(answers)) {
        if (ans && typeof ans === 'object' && ans.regNo !== undefined) {
          remainingPublicRegNoAnswers += 1;
        }
      }
    }
  }

  return {
    totalQueries: keys.length,
    remainingPublicRegNoQueries,
    remainingPublicRegNoAnswers,
    totalAuditedMissing,
    clean: remainingPublicRegNoQueries === 0 && remainingPublicRegNoAnswers === 0
  };
}

async function scrubForumRecords(rtdb, { apply = false, rollback = false, backup = null, pageSize = DEFAULT_PAGE_SIZE } = {}) {
  const keys = await listForumQueryKeys(rtdb);
  const pages = chunkKeys(keys, pageSize);

  if (rollback) {
    const backupSnapshot = backup && backup.snapshot ? backup.snapshot : null;
    const conflicts = [];
    let restoredQueries = 0;
    let restoredAnswers = 0;
    let skippedPostBackup = 0;
    let deletedSinceBackup = 0;

    if (backupSnapshot) {
      const backupKeys = Object.keys(backupSnapshot).sort();
      const backupSet = new Set(backupKeys);

      for (const batch of chunkKeys(backupKeys, pageSize)) {
        const currentBatch = await Promise.all(
          batch.map((qId) => rtdb.rtdbGet(`cs_department_forum_queries_global/${qId}`))
        );
        for (let i = 0; i < batch.length; i += 1) {
          const queryId = batch[i];
          const backupQuery = backupSnapshot[queryId];
          const currentQuery = currentBatch[i];
          if (!backupQuery || typeof backupQuery !== 'object') continue;
          if (!currentQuery || typeof currentQuery !== 'object') {
            deletedSinceBackup += 1;
            conflicts.push({ type: 'query', queryId, reason: 'deleted_since_backup' });
            continue;
          }

          if (backupQuery.regNo) {
            if (currentQuery.regNo && currentQuery.regNo !== backupQuery.regNo) {
              conflicts.push({ type: 'query', queryId, reason: 'regno_mismatch' });
            } else if (currentQuery.text !== backupQuery.text) {
              conflicts.push({ type: 'query', queryId, reason: 'content_modified_since_backup' });
            } else if (!currentQuery.regNo) {
              if (apply) {
                const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}`, (live) => {
                  if (!live || typeof live !== 'object' || live.regNo || live.text !== backupQuery.text) {
                    return undefined;
                  }
                  return { ...live, regNo: backupQuery.regNo };
                });
                if (tx && tx.committed) restoredQueries += 1;
                else conflicts.push({ type: 'query', queryId, reason: 'concurrent_modification_conflict' });
              } else {
                restoredQueries += 1;
              }
            }
          }

          const backupAnswers = backupQuery.answers && typeof backupQuery.answers === 'object' ? backupQuery.answers : {};
          const currentAnswers = currentQuery.answers && typeof currentQuery.answers === 'object' ? currentQuery.answers : {};
          for (const [answerId, backupAns] of Object.entries(backupAnswers)) {
            if (!backupAns || typeof backupAns !== 'object') continue;
            const currentAns = currentAnswers[answerId];
            if (!currentAns || typeof currentAns !== 'object') {
              deletedSinceBackup += 1;
              conflicts.push({ type: 'answer', queryId, answerId, reason: 'deleted_since_backup' });
              continue;
            }
            if (backupAns.regNo) {
              if (currentAns.regNo && currentAns.regNo !== backupAns.regNo) {
                conflicts.push({ type: 'answer', queryId, answerId, reason: 'regno_mismatch' });
              } else if (currentAns.text !== backupAns.text) {
                conflicts.push({ type: 'answer', queryId, answerId, reason: 'content_modified_since_backup' });
              } else if (!currentAns.regNo) {
                if (apply) {
                  const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}/answers/${answerId}`, (live) => {
                    if (!live || typeof live !== 'object' || live.regNo || live.text !== backupAns.text) {
                      return undefined;
                    }
                    return { ...live, regNo: backupAns.regNo };
                  });
                  if (tx && tx.committed) restoredAnswers += 1;
                  else conflicts.push({ type: 'answer', queryId, answerId, reason: 'concurrent_modification_conflict' });
                } else {
                  restoredAnswers += 1;
                }
              }
            }
          }
        }
      }

      for (const batch of pages) {
        const currentBatch = await Promise.all(
          batch.map((qId) => rtdb.rtdbGet(`cs_department_forum_queries_global/${qId}`))
        );
        for (let i = 0; i < batch.length; i += 1) {
          const queryId = batch[i];
          const currentQuery = currentBatch[i];
          if (!backupSet.has(queryId)) {
            skippedPostBackup += 1;
            continue;
          }
          const backupAnswers = (backupSnapshot[queryId] && backupSnapshot[queryId].answers) || {};
          const currentAnswers = (currentQuery && currentQuery.answers) || {};
          for (const answerId of Object.keys(currentAnswers)) {
            if (!Object.prototype.hasOwnProperty.call(backupAnswers, answerId)) {
              skippedPostBackup += 1;
            }
          }
        }
      }
    } else {
      const auditQueries = (await rtdb.rtdbGet('cs_department_forum_audit/queries')) || {};
      const auditAnswers = (await rtdb.rtdbGet('cs_department_forum_audit/answers')) || {};
      for (const [queryId, audit] of Object.entries(auditQueries)) {
        if (!audit || audit.source !== 'historical-migration') {
          skippedPostBackup += 1;
          continue;
        }
        const liveQuery = await rtdb.rtdbGet(`cs_department_forum_queries_global/${queryId}`);
        if (liveQuery && audit.regNo && !liveQuery.regNo) {
          if (apply) {
            const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}`, (live) => {
              if (!live || typeof live !== 'object' || live.regNo) return undefined;
              return { ...live, regNo: audit.regNo };
            });
            if (tx && tx.committed) restoredQueries += 1;
          } else {
            restoredQueries += 1;
          }
        }
      }
      for (const [queryId, answersMap] of Object.entries(auditAnswers)) {
        for (const [answerId, audit] of Object.entries(answersMap || {})) {
          if (!audit || audit.source !== 'historical-migration') {
            skippedPostBackup += 1;
            continue;
          }
          const liveAns = await rtdb.rtdbGet(`cs_department_forum_queries_global/${queryId}/answers/${answerId}`);
          if (liveAns && audit.regNo && !liveAns.regNo) {
            if (apply) {
              const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}/answers/${answerId}`, (live) => {
                if (!live || typeof live !== 'object' || live.regNo) return undefined;
                return { ...live, regNo: audit.regNo };
              });
              if (tx && tx.committed) restoredAnswers += 1;
            } else {
              restoredAnswers += 1;
            }
          }
        }
      }
    }

    return {
      mode: 'rollback',
      apply,
      restoredQueries,
      restoredAnswers,
      skippedPostBackup,
      deletedSinceBackup,
      conflictCount: conflicts.length,
      conflicts
    };
  }

  let queriesWithRegNo = 0;
  let answersWithRegNo = 0;
  let concurrentSkips = 0;

  for (const batch of pages) {
    const records = await Promise.all(
      batch.map((qId) => rtdb.rtdbGet(`cs_department_forum_queries_global/${qId}`))
    );
    for (let i = 0; i < batch.length; i += 1) {
      const queryId = batch[i];
      const query = records[i];
      if (!query || typeof query !== 'object') continue;

      if (query.regNo) {
        queriesWithRegNo += 1;
        if (apply) {
          await rtdb.rtdbCasTransaction(`cs_department_forum_audit/queries/${queryId}`, (existingAudit) => {
            if (existingAudit) return existingAudit;
            return {
              uid: query.uid || null,
              regNo: String(query.regNo),
              author: String(query.author || ''),
              role: String(query.role || 'Student'),
              createdAt: String(query.timestamp || new Date().toISOString()),
              source: 'historical-migration'
            };
          });
          const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}`, (live) => {
            if (!live || typeof live !== 'object' || !live.regNo) return undefined;
            const copy = { ...live };
            delete copy.regNo;
            return copy;
          });
          if (!tx || !tx.committed) concurrentSkips += 1;
        }
      }

      const answers = query.answers && typeof query.answers === 'object' ? query.answers : {};
      for (const [answerId, answer] of Object.entries(answers)) {
        if (!answer || typeof answer !== 'object' || !answer.regNo) continue;
        answersWithRegNo += 1;
        if (apply) {
          await rtdb.rtdbCasTransaction(`cs_department_forum_audit/answers/${queryId}/${answerId}`, (existingAudit) => {
            if (existingAudit) return existingAudit;
            return {
              uid: answer.uid || null,
              regNo: String(answer.regNo),
              queryId,
              author: String(answer.author || ''),
              role: String(answer.role || 'Student'),
              createdAt: String(answer.timestamp || new Date().toISOString()),
              source: 'historical-migration'
            };
          });
          const tx = await rtdb.rtdbCasTransaction(`cs_department_forum_queries_global/${queryId}/answers/${answerId}`, (live) => {
            if (!live || typeof live !== 'object' || !live.regNo) return undefined;
            const copy = { ...live };
            delete copy.regNo;
            return copy;
          });
          if (!tx || !tx.committed) concurrentSkips += 1;
        }
      }
    }
  }

  return {
    mode: 'scrub',
    apply,
    pagesProcessed: pages.length,
    totalQueries: keys.length,
    queriesWithRegNo,
    answersWithRegNo,
    concurrentSkips
  };
}

function getArgValue(argv, prefix) {
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const environment = resolveMigrationEnvironment(env);
  const options = validateMigrationOptions(argv, env);
  const rollback = argv.includes('--rollback');
  const verifyOnly = argv.includes('--verify');
  const backupOut = getArgValue(argv, '--backup-out=');
  const backupIn = getArgValue(argv, '--backup-in=');
  const pageSize = Number(getArgValue(argv, '--page-size=') || DEFAULT_PAGE_SIZE);
  const config = resolveBackendConfig({
    ...env,
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: environment.projectId,
    FIREBASE_AUTH_EMULATOR_HOST: environment.authHost,
    FIREBASE_DATABASE_EMULATOR_HOST: environment.databaseHost,
    FIREBASE_DATABASE_URL: environment.databaseUrl
  });
  const rtdb = createFirebaseRestClient(config);

  if (backupOut) {
    const backup = await createForumBackup(rtdb, { pageSize });
    fs.writeFileSync(path.resolve(backupOut), JSON.stringify(backup, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ mode: 'backup', createdAt: backup.createdAt, totalQueries: backup.totalQueries, totalAnswers: backup.totalAnswers }));
    return;
  }

  if (verifyOnly) {
    const verification = await verifyForumMigration(rtdb, { pageSize });
    console.log(JSON.stringify({ mode: 'verify', ...verification }));
    return;
  }

  let backup = null;
  if (backupIn) {
    backup = JSON.parse(fs.readFileSync(path.resolve(backupIn), 'utf8'));
  }
  const summary = await scrubForumRecords(rtdb, { apply: options.apply, rollback, backup, pageSize });
  console.log(JSON.stringify(summary));
}

if (require.main === module) {
  main().catch((error) => {
    const msg = error && error.code === 'ERR_UNSAFE_FIREBASE_ENV' ? error.message : 'Forum migration failed.';
    console.error(msg);
    process.exitCode = 1;
  });
}

module.exports = {
  listForumQueryKeys,
  chunkKeys,
  createForumBackup,
  verifyForumMigration,
  scrubForumRecords
};
