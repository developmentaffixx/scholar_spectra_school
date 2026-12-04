import crypto from 'node:crypto';

const MAX_ATTEMPTS = 5;

function hashCode(email, code) {
  return crypto.createHash('sha256').update(`${email}:${code}`).digest('hex');
}

/**
 * One-time-password store. Uses MySQL when available so codes survive restarts and work
 * across several server instances, and falls back to memory otherwise. Codes are stored hashed.
 */
export function createOtpStore({ getPool, isDbConnected, ttlMs }) {
  const memory = new Map();

  async function issue(email, code) {
    const expiresAt = Date.now() + ttlMs;
    const codeHash = hashCode(email, code);
    if (isDbConnected()) {
      await getPool().query(
        `INSERT INTO admin_otps (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0)
         ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), expires_at = VALUES(expires_at), attempts = 0`,
        [email, codeHash, expiresAt]
      );
    } else {
      memory.set(email, { codeHash, expiresAt, attempts: 0 });
    }
    return expiresAt;
  }

  async function load(email) {
    if (isDbConnected()) {
      const [rows] = await getPool().query(
        'SELECT code_hash AS codeHash, expires_at AS expiresAt, attempts FROM admin_otps WHERE email = ?',
        [email]
      );
      return rows[0] ? { ...rows[0], expiresAt: Number(rows[0].expiresAt) } : null;
    }
    return memory.get(email) || null;
  }

  async function clear(email) {
    if (isDbConnected()) {
      await getPool().query('DELETE FROM admin_otps WHERE email = ?', [email]);
    } else {
      memory.delete(email);
    }
  }

  async function bumpAttempts(email, entry) {
    if (isDbConnected()) {
      await getPool().query('UPDATE admin_otps SET attempts = attempts + 1 WHERE email = ?', [email]);
    } else {
      entry.attempts += 1;
    }
  }

  /** @returns {{ok: true} | {ok: false, reason: 'missing'|'expired'|'locked'|'invalid'}} */
  async function check(email, code) {
    const entry = await load(email);
    if (!entry) return { ok: false, reason: 'missing' };
    if (Date.now() > entry.expiresAt) {
      await clear(email);
      return { ok: false, reason: 'expired' };
    }
    const provided = Buffer.from(hashCode(email, code), 'hex');
    const expected = Buffer.from(entry.codeHash, 'hex');
    const matches = provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
    if (!matches) {
      const attemptsAfter = entry.attempts + 1;
      await bumpAttempts(email, entry);
      if (attemptsAfter >= MAX_ATTEMPTS) {
        await clear(email);
        return { ok: false, reason: 'locked' };
      }
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true };
  }

  return { issue, check, clear };
}
