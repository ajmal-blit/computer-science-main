'use strict';

const crypto = require('node:crypto');
const net = require('node:net');

const DEFAULT_SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 64 });
const DUMMY_SALT = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');

function scryptAsync(password, salt, keylen, params) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      keylen,
      { N: params.N, r: params.r, p: params.p, maxmem: 128 * 1024 * 1024 },
      (err, derivedKey) => (err ? reject(err) : resolve(derivedKey))
    );
  });
}

async function hashPasswordScrypt(password, params = DEFAULT_SCRYPT_PARAMS) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 128) {
    throw new Error('Password length must be between 1 and 128 characters.');
  }
  const effective = {
    N: Number(params && params.N) || DEFAULT_SCRYPT_PARAMS.N,
    r: Number(params && params.r) || DEFAULT_SCRYPT_PARAMS.r,
    p: Number(params && params.p) || DEFAULT_SCRYPT_PARAMS.p,
    keylen: Number(params && params.keylen) || DEFAULT_SCRYPT_PARAMS.keylen
  };
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, effective.keylen, effective);
  return {
    algorithm: 'scrypt',
    N: effective.N,
    r: effective.r,
    p: effective.p,
    keylen: effective.keylen,
    salt: salt.toString('hex'),
    hash: derived.toString('hex')
  };
}

async function verifyPasswordScrypt(password, record, fallbackParams = DEFAULT_SCRYPT_PARAMS) {
  const validRecord = Boolean(
    record &&
    record.algorithm === 'scrypt' &&
    typeof record.salt === 'string' &&
    typeof record.hash === 'string'
  );
  const params = validRecord
    ? {
        N: Number(record.N) || fallbackParams.N,
        r: Number(record.r) || fallbackParams.r,
        p: Number(record.p) || fallbackParams.p,
        keylen: Number(record.keylen) || fallbackParams.keylen
      }
    : fallbackParams;
  const salt = validRecord ? Buffer.from(record.salt, 'hex') : DUMMY_SALT;
  const expected = validRecord
    ? Buffer.from(record.hash, 'hex')
    : Buffer.alloc(Number(params.keylen) || DEFAULT_SCRYPT_PARAMS.keylen, 0xaa);
  const input = typeof password === 'string' ? password : '';
  const actual = await scryptAsync(input, salt, expected.length, params);
  const matched = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  return validRecord && matched;
}

function hmacKey(secret, namespace, value) {
  return crypto
    .createHmac('sha256', String(secret))
    .update(`${String(namespace)}:${String(value || '')}`)
    .digest('hex');
}

function normalizeIpValue(raw) {
  let ip = String(raw || '').trim().toLowerCase();
  if (!ip) return 'unknown';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (net.isIPv4(ip)) return ip;
  if (net.isIPv6(ip)) {
    const expanded = ip.split('::');
    const left = expanded[0] ? expanded[0].split(':') : [];
    const right = expanded.length > 1 && expanded[1] ? expanded[1].split(':') : [];
    const missing = Math.max(0, 8 - (left.length + right.length));
    const full = [...left, ...Array(missing).fill('0'), ...right].map((g) => g.padStart(4, '0'));
    return `${full.slice(0, 4).join(':')}::/64`;
  }
  return 'unknown';
}

function resolveClientIp(req, trustProxyMode = 'none', trustProxyHops = 1) {
  const peerIp = normalizeIpValue(req && req.socket && req.socket.remoteAddress);
  if (trustProxyMode === 'none') return peerIp;

  const forwarded = req && req.headers && req.headers['x-forwarded-for'];
  if (!forwarded) return peerIp;
  const parts = String(forwarded).split(',').map((item) => item.trim()).filter(Boolean);
  if (parts.length === 0) return peerIp;
  if (trustProxyMode === 'rightmost') {
    return normalizeIpValue(parts[parts.length - 1]);
  }
  if (trustProxyMode === 'hops') {
    const hops = Math.max(1, Math.floor(Number(trustProxyHops) || 1));
    const index = Math.max(0, parts.length - hops);
    return normalizeIpValue(parts[index]);
  }
  return peerIp;
}

module.exports = {
  DEFAULT_SCRYPT_PARAMS,
  hashPasswordScrypt,
  verifyPasswordScrypt,
  hmacKey,
  normalizeIpValue,
  resolveClientIp
};
