import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb, logActivity, nowIso, runImmediateTransaction } from '../db/database.ts';
import type { UserRecord, UserRole } from '../../src/types/kynova.ts';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface AuthenticatedRequest extends Request {
  user?: UserRecord;
  sessionId?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function getSetupStatus(): { needsSetup: boolean; envAdminOverride: boolean } {
  const db = getDb();
  const count = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const envAdminOverride = Boolean(process.env.KYNOVA_ADMIN_PASSWORD?.trim());
  return {
    needsSetup: count === 0 && !envAdminOverride,
    envAdminOverride,
  };
}

export function setupInitialAdmin(username: string, password: string): { user: UserRecord; token: string; expiresAt: string } {
  const trimmedUser = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(trimmedUser)) {
    throw new Error('Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).');
  }
  if (password.length < 8) {
    throw new Error('Password minimal 8 karakter.');
  }

  return runImmediateTransaction((db) => {
    const existing = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (existing > 0) {
      throw new Error('Akun Administrator awal sudah dibuat. Silakan login.');
    }

    const now = nowIso();
    const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const passwordHash = hashPassword(password);

    db.prepare(`
      INSERT INTO users (id, username, password_hash, role, is_active, last_login_at, created_at, updated_at)
      VALUES (?, ?, ?, 'admin', 1, ?, ?, ?)
    `).run(userId, trimmedUser, passwordHash, now, now, now);

    const { token, expiresAt } = createSessionRow(db, userId);

    logActivity({
      eventType: 'auth_setup',
      title: 'Administrator Awal Dikonfigurasi',
      description: `Akun administrator "${trimmedUser}" berhasil dibuat untuk KYNOVA AI OFFICE.`,
      metadata: { userId, role: 'admin' },
    });

    const user = db
      .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?')
      .get(userId) as UserRecord;

    return { user, token, expiresAt };
  });
}

function createSessionRow(db: ReturnType<typeof getDb>, userId: string): { id: string; token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(`
    INSERT INTO user_sessions (id, user_id, token_hash, expires_at, revoked_at, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?)
  `).run(sessionId, userId, tokenHash, expiresAt, now, now);

  return { id: sessionId, token, expiresAt };
}

export function loginUser(username: string, password: string): { user: UserRecord; token: string; expiresAt: string } {
  const trimmedUser = username.trim().toLowerCase();
  const db = getDb();

  // Support optional KYNOVA_ADMIN_PASSWORD env override cleanly
  const envAdminPass = process.env.KYNOVA_ADMIN_PASSWORD?.trim();
  if (envAdminPass && trimmedUser === 'admin') {
    const expectedBuf = Buffer.from(envAdminPass, 'utf8');
    const providedBuf = Buffer.from(password, 'utf8');
    const matchesEnv =
      expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);

    if (matchesEnv) {
      return runImmediateTransaction((txDb) => {
        let row = txDb
          .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users WHERE username = ?')
          .get('admin') as UserRecord | undefined;
        const now = nowIso();
        if (!row) {
          const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
          txDb
            .prepare(`
              INSERT INTO users (id, username, password_hash, role, is_active, last_login_at, created_at, updated_at)
              VALUES (?, 'admin', ?, 'admin', 1, ?, ?, ?)
            `)
            .run(userId, hashPassword(envAdminPass), now, now, now);
          row = txDb
            .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?')
            .get(userId) as UserRecord;
        } else {
          txDb.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
        }
        const { token, expiresAt } = createSessionRow(txDb, row.id);
        return { user: row, token, expiresAt };
      });
    }
  }

  const row = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(trimmedUser) as (UserRecord & { password_hash: string }) | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new Error('Username atau password tidak valid.');
  }

  if (row.is_active !== 1) {
    throw new Error('Akun ini sedang dinonaktifkan oleh Administrator.');
  }

  return runImmediateTransaction((txDb) => {
    const now = nowIso();
    txDb.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    const { token, expiresAt } = createSessionRow(txDb, row.id);

    logActivity({
      eventType: 'auth_login',
      title: 'Sesi Pengguna Dimulai',
      description: `Pengguna "${row.username}" (${row.role}) masuk ke sistem.`,
      metadata: { userId: row.id, role: row.role },
    });

    const safeUser: UserRecord = {
      id: row.id,
      username: row.username,
      role: row.role,
      is_active: row.is_active,
      last_login_at: now,
      created_at: row.created_at,
      updated_at: now,
    };
    return { user: safeUser, token, expiresAt };
  });
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function validateSessionToken(token: string): { user: UserRecord; sessionId: string; expiresAt: string } | null {
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  const now = nowIso();

  const row = db
    .prepare(`
      SELECT
        s.id as session_id,
        s.expires_at,
        s.revoked_at,
        u.id,
        u.username,
        u.role,
        u.is_active,
        u.last_login_at,
        u.created_at,
        u.updated_at
      FROM user_sessions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | (UserRecord & { session_id: string; expires_at: string; revoked_at: string | null })
    | undefined;

  if (!row) return null;
  if (row.revoked_at !== null) return null;
  if (row.is_active !== 1) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;

  db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(now, row.session_id);

  return {
    sessionId: row.session_id,
    expiresAt: row.expires_at,
    user: {
      id: row.id,
      username: row.username,
      role: row.role,
      is_active: row.is_active,
      last_login_at: row.last_login_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    },
  };
}

export function revokeSessionById(sessionId: string): void {
  const db = getDb();
  db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(
    nowIso(),
    sessionId
  );
}

export function createUserAccount(params: { username: string; password: string; role: UserRole }): UserRecord {
  const trimmed = params.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(trimmed)) {
    throw new Error('Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).');
  }
  if (params.password.length < 8) {
    throw new Error('Password minimal 8 karakter.');
  }
  if (params.role !== 'admin' && params.role !== 'operator') {
    throw new Error('Role harus admin atau operator.');
  }

  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(trimmed);
  if (exists) {
    throw new Error(`Username "${trimmed}" sudah digunakan.`);
  }

  const now = nowIso();
  const id = `usr_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO users (id, username, password_hash, role, is_active, last_login_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, NULL, ?, ?)
  `).run(id, trimmed, hashPassword(params.password), params.role, now, now);

  logActivity({
    eventType: 'user_created',
    title: 'Akun Pengguna Dibuat',
    description: `Akun "${trimmed}" dengan peran ${params.role} berhasil ditambahkan.`,
    metadata: { userId: id, role: params.role },
  });

  return db
    .prepare('SELECT id, username, role, is_active, last_login_at, created_at, updated_at FROM users WHERE id = ?')
    .get(id) as UserRecord;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' });
    return;
  }

  const validated = validateSessionToken(token);
  if (!validated) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah kedaluwarsa. Silakan login kembali.' });
    return;
  }

  req.user = validated.user;
  req.sessionId = validated.sessionId;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Autentikasi diperlukan.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Akses ditolak. Operasi ini hanya tersedia untuk Administrator.' });
    return;
  }
  next();
}
