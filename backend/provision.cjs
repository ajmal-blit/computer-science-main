'use strict';

const { hashPasswordScrypt, hmacKey } = require('./crypto-utils.cjs');

function normalizeRegNo(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}

function isValidRegNo(value) {
  const reg = normalizeRegNo(value);
  return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
}

async function provisionCredentialVerifier({ config, rtdb, regNo, uid, password, disabled = false }) {
  const normalized = normalizeRegNo(regNo);
  if (!isValidRegNo(normalized)) {
    throw new Error('Invalid registration number for credential provisioning.');
  }
  if (typeof uid !== 'string' || !uid) {
    throw new Error('Firebase Auth UID is required for credential provisioning.');
  }
  const hashed = await hashPasswordScrypt(password, config.scrypt);
  const accountKey = hmacKey(config.hmacSecret, 'auth-acct', normalized);
  const record = {
    uid,
    ...hashed,
    disabled: Boolean(disabled),
    updatedAt: new Date().toISOString()
  };
  await rtdb.rtdbPut(`serverPrivate/authAccounts/${accountKey}`, record);
  return { accountKey };
}

async function removeCredentialVerifier({ config, rtdb, regNo }) {
  const normalized = normalizeRegNo(regNo);
  if (!isValidRegNo(normalized)) return;
  const accountKey = hmacKey(config.hmacSecret, 'auth-acct', normalized);
  await rtdb.rtdbDelete(`serverPrivate/authAccounts/${accountKey}`);
}

module.exports = {
  provisionCredentialVerifier,
  removeCredentialVerifier
};
