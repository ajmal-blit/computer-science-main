#!/usr/bin/env node
'use strict';

/*
 * Emulator-only historical forum privacy migration, backup, and rollback utility.
 * Preserves all historical queries and answers while relocating exposed
 * regNo attribution into admin-only cs_department_forum_audit.
 * Rollback uses an explicit backup snapshot or historical-migration metadata
 * and strictly never overwrites records created after the backup.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  resolveMigrationEnvironment,
  validateMigrationOptions
} = require('./firebase-env-safety.cjs');
const { resolveBackendConfig } = require('../backend/config.cjs');
const { createFirebaseRestClient } = require('../backend/firebase-rest.cjs');

async function createForumBackup(rtdb) {
  const forumTree = (await rtdb.rtdbGet('cs_department_forum_queries_global')) || {};
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    snapshot: forumTree
  };
}

async function scrubForumRecords(rtdb, { apply = false, rollback = false, backup = null } = {}) {
  const forumTree = (await rtdb.rtdbGet('cs_department_forum_queries_global')) || {};
  const queryEntries = Object.entries(forumTree);

  if (rollback) {
    const auditQueries = (await rtdb.rtdbGet('cs_department_forum_audit/queries')) || {};
    const auditAnswers = (await rtdb.rtdbGet('cs_department_forum_audit/answers')) || {};
    const backupSnapshot = backup && backup.snapshot ? backup.snapshot : null;
    let restoredQueries = 0;
    let restoredAnswers = 0;
    let skippedPostBackup = 0;

    if (backupSnapshot) {
      for (const [queryId, backupQuery] of Object.entries(backupSnapshot)) {
        if (!backupQuery || typeof backupQuery !== 'object') continue;
        const currentQuery = forumTree[queryId];
        if (!currentQuery || typeof currentQuery !== 'object') continue;
        if (backupQuery.regNo && !currentQuery.regNo) {
          if (apply) {
            await rtdb.rtdbPut(`cs_department_forum_queries_global/${queryId}/regNo`, backupQuery.regNo);
          }
          restoredQueries += 1;
        }
        const backupAnswers = backupQuery.answers && typeof backupQuery.answers === 'object' ? backupQuery.answers : {};
        const currentAnswers = currentQuery.answers && typeof currentQuery.answers === 'object' ? currentQuery.answers : {};
        for (const [answerId, backupAns] of Object.entries(backupAnswers)) {
          if (!backupAns || typeof backupAns !== 'object') continue;
          const currentAns = currentAnswers[answerId];
          if (!currentAns || typeof currentAns !== 'object') continue;
          if (backupAns.regNo && !currentAns.regNo) {
            if (apply) {
              await rtdb.rtdbPut(`cs_department_forum_queries_global/${queryId}/answers/${answerId}/regNo`, backupAns.regNo);
            }
            restoredAnswers += 1;
          }
        }
      }
      for (const [queryId, currentQuery] of queryEntries) {
        if (!Object.prototype.hasOwnProperty.call(backupSnapshot, queryId)) {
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
    } else {
      for (const [queryId, audit] of Object.entries(auditQueries)) {
        if (!audit || audit.source !== 'historical-migration') {
          skippedPostBackup += 1;
          continue;
        }
        if (forumTree[queryId] && audit.regNo && !forumTree[queryId].regNo) {
          if (apply) {
            await rtdb.rtdbPut(`cs_department_forum_queries_global/${queryId}/regNo`, audit.regNo);
          }
          restoredQueries += 1;
        }
      }
      for (const [queryId, answersMap] of Object.entries(auditAnswers)) {
        const parentAnswers = (forumTree[queryId] && forumTree[queryId].answers) || {};
        for (const [answerId, audit] of Object.entries(answersMap || {})) {
          if (!audit || audit.source !== 'historical-migration') {
            skippedPostBackup += 1;
            continue;
          }
          if (parentAnswers[answerId] && audit.regNo && !parentAnswers[answerId].regNo) {
            if (apply) {
              await rtdb.rtdbPut(`cs_department_forum_queries_global/${queryId}/answers/${answerId}/regNo`, audit.regNo);
            }
            restoredAnswers += 1;
          }
        }
      }
    }
    return { mode: 'rollback', apply, restoredQueries, restoredAnswers, skippedPostBackup };
  }

  let queriesWithRegNo = 0;
  let answersWithRegNo = 0;
  for (const [queryId, query] of queryEntries) {
    if (!query || typeof query !== 'object') continue;
    if (query.regNo) {
      queriesWithRegNo += 1;
      if (apply) {
        const existingAudit = await rtdb.rtdbGet(`cs_department_forum_audit/queries/${queryId}`);
        if (!existingAudit) {
          await rtdb.rtdbPut(`cs_department_forum_audit/queries/${queryId}`, {
            uid: query.uid || null,
            regNo: String(query.regNo),
            author: String(query.author || ''),
            role: String(query.role || 'Student'),
            createdAt: String(query.timestamp || new Date().toISOString()),
            source: 'historical-migration'
          });
        }
        await rtdb.rtdbDelete(`cs_department_forum_queries_global/${queryId}/regNo`);
      }
    }
    const answers = query.answers && typeof query.answers === 'object' ? query.answers : {};
    for (const [answerId, answer] of Object.entries(answers)) {
      if (!answer || typeof answer !== 'object' || !answer.regNo) continue;
      answersWithRegNo += 1;
      if (apply) {
        const existingAudit = await rtdb.rtdbGet(`cs_department_forum_audit/answers/${queryId}/${answerId}`);
        if (!existingAudit) {
          await rtdb.rtdbPut(`cs_department_forum_audit/answers/${queryId}/${answerId}`, {
            uid: answer.uid || null,
            regNo: String(answer.regNo),
            queryId,
            author: String(answer.author || ''),
            role: String(answer.role || 'Student'),
            createdAt: String(answer.timestamp || new Date().toISOString()),
            source: 'historical-migration'
          });
        }
        await rtdb.rtdbDelete(`cs_department_forum_queries_global/${queryId}/answers/${answerId}/regNo`);
      }
    }
  }
  return {
    mode: 'scrub',
    apply,
    totalQueries: queryEntries.length,
    queriesWithRegNo,
    answersWithRegNo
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
  const backupOut = getArgValue(argv, '--backup-out=');
  const backupIn = getArgValue(argv, '--backup-in=');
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
    const backup = await createForumBackup(rtdb);
    fs.writeFileSync(path.resolve(backupOut), JSON.stringify(backup, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ mode: 'backup', createdAt: backup.createdAt, totalQueries: Object.keys(backup.snapshot).length }));
    return;
  }

  let backup = null;
  if (backupIn) {
    backup = JSON.parse(fs.readFileSync(path.resolve(backupIn), 'utf8'));
  }
  const summary = await scrubForumRecords(rtdb, { apply: options.apply, rollback, backup });
  console.log(JSON.stringify(summary));
}

if (require.main === module) {
  main().catch((error) => {
    const msg = error && error.code === 'ERR_UNSAFE_FIREBASE_ENV' ? error.message : 'Forum migration failed.';
    console.error(msg);
    process.exitCode = 1;
  });
}

module.exports = { createForumBackup, scrubForumRecords };
