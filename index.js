import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { v2 as cloudinary } from 'cloudinary';
import { initDatabase, getPool } from './db.js';
import { buildEnquiryEmailHtml, buildOtpEmailHtml } from './emailTemplates.js';
import { createOtpStore } from './otpStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const IS_PROD = process.env.NODE_ENV === 'production';

const ENQUIRIES_FILE = path.join(__dirname, 'data', 'enquiries.json');
const ADMIN_PASSWORDS_FILE = path.join(__dirname, 'data', 'admin-passwords.json');
const OTP_TTL_MS = 3 * 60 * 1000; // 3 minutes
const otpStore = createOtpStore({
  getPool: () => getPool(),
  isDbConnected: () => dbConnected,
  ttlMs: OTP_TTL_MS
});
const VALID_ENQUIRY_STATUSES = new Set(['New', 'Contacted', 'Visit Scheduled', 'Admitted', 'Closed']);

if (!process.env.JWT_SECRET && IS_PROD) {
  console.error('JWT_SECRET must be set when NODE_ENV=production. Exiting.');
  process.exit(1);
}
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET) {
  console.warn('Warning: JWT_SECRET is not set in .env; using an ephemeral secret (admins are logged out on restart).');
}

function createMailTransport() {
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '');
  if (!smtpUser || !smtpPass) return null;
  return {
    user: smtpUser,
    transporter: nodemailer.createTransport({ service: 'gmail', auth: { user: smtpUser, pass: smtpPass } })
  };
}

const PHONE_RE = /^\d{10}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function clip(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(plainPassword, stored) {
  const input = String(plainPassword || '');
  if (typeof stored === 'string' && stored.includes(':')) {
    const [salt, hash] = stored.split(':');
    if (salt && hash) {
      const derived = crypto.scryptSync(input, salt, 64);
      const expected = Buffer.from(hash, 'hex');
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    }
  }
  if (stored && typeof stored === 'object' && stored.salt && stored.hash) {
    const derived = crypto.scryptSync(input, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(String(stored || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readAdminPasswordOverrides() {
  try {
    if (!fs.existsSync(ADMIN_PASSWORDS_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(ADMIN_PASSWORDS_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAdminPasswordOverride(email, newPassword) {
  const overrides = readAdminPasswordOverrides();
  overrides[email.toLowerCase()] = hashPassword(newPassword);
  fs.mkdirSync(path.dirname(ADMIN_PASSWORDS_FILE), { recursive: true });
  fs.writeFileSync(ADMIN_PASSWORDS_FILE, JSON.stringify(overrides, null, 2), 'utf8');
}

function getAdminAccounts() {
  const overrides = readAdminPasswordOverrides();
  const superEmail = process.env.SUPER_ADMIN_EMAIL;
  const superPass = process.env.SUPER_ADMIN_PASSWORD;
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPass = process.env.ADMIN_PASSWORD;

  const accounts = [];
  if (superEmail && (overrides[superEmail.toLowerCase()] || superPass)) {
    accounts.push({
      role: 'SUPER_ADMIN',
      email: superEmail,
      password: overrides[superEmail.toLowerCase()] || superPass
    });
  }
  if (adminEmail && (overrides[adminEmail.toLowerCase()] || adminPass)) {
    accounts.push({
      role: 'ADMIN',
      email: adminEmail,
      password: overrides[adminEmail.toLowerCase()] || adminPass
    });
  }
  return accounts;
}

async function findAdminAccountByEmail(cleanEmail) {
  if (dbConnected) {
    const [rows] = await getPool().query(
      'SELECT id, email, role, password_hash, is_active FROM admin_users WHERE LOWER(email) = ? AND is_active = 1 LIMIT 1',
      [cleanEmail]
    );
    if (rows[0]) {
      return {
        id: rows[0].id,
        email: rows[0].email,
        role: rows[0].role,
        password: rows[0].password_hash,
        fromDb: true
      };
    }
    return null;
  }
  return getAdminAccounts().find((acc) => acc.email.toLowerCase() === cleanEmail) || null;
}

async function updateAdminAccountPassword(email, newPassword) {
  const { salt, hash } = hashPassword(newPassword);
  if (dbConnected) {
    await getPool().query(
      'UPDATE admin_users SET password_hash = ? WHERE LOWER(email) = ?',
      [`${salt}:${hash}`, email.toLowerCase()]
    );
    return;
  }
  writeAdminPasswordOverride(email, newPassword);
}

function readFileEnquiries() {
  try {
    if (!fs.existsSync(ENQUIRIES_FILE)) return [];
    const raw = fs.readFileSync(ENQUIRIES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFileEnquiries(items) {
  fs.mkdirSync(path.dirname(ENQUIRIES_FILE), { recursive: true });
  fs.writeFileSync(ENQUIRIES_FILE, JSON.stringify(items, null, 2), 'utf8');
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

function slugifySegment(str) {
  return String(str || 'general')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'general';
}

const app = express();
const PORT = Number(process.env.PORT || 5000);
const allowedOrigins = String(process.env.CORS_ORIGIN || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Origin not allowed by CORS'));
    }
  })
);
if (process.env.TRUST_PROXY) {
  // Set TRUST_PROXY=1 only when running behind a reverse proxy/load balancer.
  app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
}
const smallJson = express.json({ limit: '100kb' });
// Gallery uploads carry base64 images and get their own larger parser on that route.
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/gallery') return next();
  return smallJson(req, res, next);
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Too many authentication attempts. Please try again later.' }
});

const publicWriteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Too many requests. Please try again later.' }
});

function requireAuth(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ ok: false, message: 'Authentication required.' });
  }
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ ok: false, message: 'Invalid or expired session token.' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.admin || !roles.includes(req.admin.role)) {
      return res.status(403).json({ ok: false, message: 'Insufficient permissions.' });
    }
    return next();
  };
}

function mapRow(row) {
  return {
    id: row.id,
    parentName: row.parent_name,
    phone: row.phone,
    email: row.email || '',
    grade: row.grade,
    source: row.source || 'Apply for Admission (2027–28)',
    message: row.message || '',
    status: row.status || 'New',
    notes: row.notes || '',
    followUpDate: formatDateOnly(row.follow_up_date),
    createdAt: row.created_at
  };
}

function formatDateOnly(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${value.getFullYear()}-${m}-${d}`;
  }
  return '';
}

let dbConnected = false;

// Best-effort audit trail. A logging failure must never block the real action.
async function logActivity(enquiryId, actor, action, detail = '') {
  if (!dbConnected) return;
  try {
    await getPool().query(
      'INSERT INTO enquiry_activity (enquiry_id, actor_email, action, detail) VALUES (?, ?, ?, ?)',
      [String(enquiryId).slice(0, 32), String(actor || 'system').slice(0, 160), action, String(detail || '').slice(0, 500)]
    );
  } catch (err) {
    console.warn('Could not record enquiry activity:', err.message);
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, database: dbConnected ? 'mysql' : 'cloudinary-only' });
});

app.post('/api/admin/login', authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');

    const account = await findAdminAccountByEmail(cleanEmail);
    if (account && verifyPassword(cleanPass, account.password)) {
      const token = jwt.sign(
        { role: account.role, email: account.email },
        JWT_SECRET,
        { expiresIn: '8h' }
      );
      return res.json({ ok: true, role: account.role, email: account.email, token });
    }

    return res.status(401).json({ ok: false, message: 'Invalid login credentials.' });
  } catch (err) {
    console.error('login error:', err);
    return res.status(500).json({ ok: false, message: 'Login failed.' });
  }
});

app.post('/api/admin/forgot-password', authLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return res.status(400).json({ ok: false, message: 'Please enter your admin email address.' });
    }

    // Same response whether or not the account exists, so emails cannot be enumerated.
    const genericReply = {
      ok: true,
      expiresInSeconds: 180,
      message: 'If this email belongs to an admin account, an OTP has been sent. It is valid for 3 minutes.'
    };

    const account = await findAdminAccountByEmail(cleanEmail);
    if (!account) {
      return res.json(genericReply);
    }

    const mail = createMailTransport();
    if (!mail) {
      return res.status(500).json({ ok: false, message: 'Email service is not configured on the server.' });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    await otpStore.issue(cleanEmail, otp);

    await mail.transporter.sendMail({
      from: `"The Scholar School Admin" <${mail.user}>`,
      to: account.email,
      subject: 'Admin Password Reset OTP (Valid for 3 Minutes)',
      html: buildOtpEmailHtml({ email: account.email, otp })
    });

    return res.json(genericReply);
  } catch (err) {
    console.error('forgot-password error:', err);
    return res.status(500).json({ ok: false, message: 'Failed to send OTP email.' });
  }
});

const OTP_FAILURE_MESSAGES = {
  missing: 'No active OTP found. Please request a new OTP.',
  expired: 'OTP has expired (3-minute limit). Please request a new OTP.',
  locked: 'Too many invalid attempts. Please request a new OTP.',
  invalid: 'Invalid OTP. Please check your email and try again.'
};

app.post('/api/admin/verify-otp', authLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanOtp = String(req.body?.otp || '').trim();

    if (!cleanEmail || !cleanOtp) {
      return res.status(400).json({ ok: false, message: 'Email and OTP are required.' });
    }

    const result = await otpStore.check(cleanEmail, cleanOtp);
    if (!result.ok) {
      return res.status(400).json({ ok: false, message: OTP_FAILURE_MESSAGES[result.reason] });
    }
    return res.json({ ok: true, message: 'OTP verified.' });
  } catch (err) {
    console.error('verify-otp error:', err);
    return res.status(500).json({ ok: false, message: 'Could not verify the OTP.' });
  }
});

app.post('/api/admin/reset-password', authLimiter, async (req, res) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const cleanOtp = String(req.body?.otp || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!cleanEmail || !cleanOtp || !newPassword) {
      return res.status(400).json({ ok: false, message: 'All fields are required.' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ ok: false, message: 'Password must be at least 8 characters long.' });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ ok: false, message: 'New password and confirm password do not match.' });
    }

    const otpResult = await otpStore.check(cleanEmail, cleanOtp);
    if (!otpResult.ok) {
      return res.status(400).json({ ok: false, message: OTP_FAILURE_MESSAGES[otpResult.reason] });
    }

    const account = await findAdminAccountByEmail(cleanEmail);
    if (!account) {
      return res.status(404).json({ ok: false, message: 'Admin account not found.' });
    }

    await updateAdminAccountPassword(account.email, newPassword);
    await otpStore.clear(cleanEmail);

    return res.json({ ok: true, message: 'Password updated successfully. You can now sign in.' });
  } catch (err) {
    console.error('reset-password error:', err);
    return res.status(500).json({ ok: false, message: 'Failed to update password.' });
  }
});

app.get('/api/enquiries', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  if (!dbConnected) {
    const rows = readFileEnquiries().sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    return res.json({ ok: true, data: rows });
  }
  try {
    const [rows] = await getPool().query(
      'SELECT * FROM enquiries ORDER BY created_at DESC'
    );
    res.json({ ok: true, data: rows.map(mapRow) });
  } catch (dbErr) {
    console.error('GET /api/enquiries MySQL failed, serving file store:', dbErr.message);
    const rows = readFileEnquiries().sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    res.json({ ok: true, data: rows });
  }
});

app.post('/api/enquiries', publicWriteLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const cleanRecord = {
      parentName: clip(body.parentName, 150),
      phone: String(body.phone ?? '').replace(/\D/g, '').slice(-10),
      email: clip(body.email, 160),
      grade: clip(body.grade, 120),
      source: clip(body.source || 'Apply for Admission (2027–28)', 120),
      message: clip(body.message, 2000)
    };

    if (!cleanRecord.parentName) {
      return res.status(400).json({ ok: false, message: 'Parent name is required.' });
    }
    if (cleanRecord.email && !EMAIL_RE.test(cleanRecord.email)) {
      return res.status(400).json({ ok: false, message: 'Please enter a valid email address.' });
    }
    if (cleanRecord.phone && !PHONE_RE.test(cleanRecord.phone)) {
      return res.status(400).json({ ok: false, message: 'Phone number must be exactly 10 digits.' });
    }
    if (!cleanRecord.phone && !cleanRecord.email) {
      return res.status(400).json({ ok: false, message: 'Please provide a 10-digit phone number or an email address.' });
    }
    if (!cleanRecord.grade) {
      return res.status(400).json({ ok: false, message: 'Grade is required.' });
    }

    const id = `TSS-2027-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const notifyTeam = (record) => {
      const mail = createMailTransport();
      if (!mail) {
        console.warn('Enquiry saved but SMTP is not configured; no notification sent.');
        return;
      }
      mail.transporter
        .sendMail({
          from: `"The Scholar School" <${mail.user}>`,
          to: process.env.MAIL_TO || mail.user,
          ...(record.email ? { replyTo: record.email } : {}),
          subject: `${record.source} — ${record.parentName}`.replace(/[\r\n]+/g, ' ').slice(0, 200),
          html: buildEnquiryEmailHtml({ ...record, id })
        })
        .catch((mailErr) => console.error('Enquiry notification email failed:', mailErr.message));
    };

    if (!dbConnected) {
      const existing = readFileEnquiries();
      const record = {
        id,
        ...cleanRecord,
        status: 'New',
        notes: '',
        createdAt: new Date().toISOString()
      };
      writeFileEnquiries([record, ...existing]);
      notifyTeam(cleanRecord);
      return res.status(201).json({ ok: true, data: record });
    }

    const pool = getPool();

    await pool.query(
      `INSERT INTO enquiries (id, parent_name, phone, email, grade, source, message, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'New', '')`,
      [
        id,
        cleanRecord.parentName,
        cleanRecord.phone,
        cleanRecord.email,
        cleanRecord.grade,
        cleanRecord.source,
        cleanRecord.message
      ]
    );

    await logActivity(id, 'parent', 'created', `Enquiry received via ${cleanRecord.source}`);
    const [createdRows] = await pool.query('SELECT * FROM enquiries WHERE id = ?', [id]);
    notifyTeam(cleanRecord);
    res.status(201).json({ ok: true, data: mapRow(createdRows[0]) });
  } catch (err) {
    console.error('POST /api/enquiries error:', err);
    res.status(500).json({ ok: false, message: 'Failed to submit enquiry.' });
  }
});

app.patch('/api/enquiries/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body || {};
    const followUpDate = req.body?.followUpDate;
    if (followUpDate !== undefined && followUpDate !== '' && followUpDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(followUpDate))) {
      return res.status(400).json({ ok: false, message: 'Invalid follow-up date.' });
    }

    if (status !== undefined && !VALID_ENQUIRY_STATUSES.has(status)) {
      return res.status(400).json({ ok: false, message: 'Invalid enquiry status.' });
    }

    if (!dbConnected) {
      const existing = readFileEnquiries();
      const idx = existing.findIndex((item) => item.id === id);
      if (idx === -1) {
        return res.status(404).json({ ok: false, message: 'Enquiry not found.' });
      }
      if (status !== undefined) existing[idx].status = status;
      if (notes !== undefined) existing[idx].notes = notes;
      if (followUpDate !== undefined) existing[idx].followUpDate = followUpDate || '';
      writeFileEnquiries(existing);
      return res.json({ ok: true, data: existing[idx] });
    }

    const fields = [];
    const values = [];

    if (status !== undefined) {
      fields.push('status = ?');
      values.push(status);
    }
    if (notes !== undefined) {
      fields.push('notes = ?');
      values.push(notes);
    }
    if (followUpDate !== undefined) {
      fields.push('follow_up_date = ?');
      values.push(followUpDate || null);
    }

    if (fields.length === 0) {
      return res.status(400).json({ ok: false, message: 'No fields to update.' });
    }

    const [beforeRows] = await getPool().query(
      'SELECT status, notes, follow_up_date FROM enquiries WHERE id = ?',
      [id]
    );
    const before = beforeRows[0];

    values.push(id);
    await getPool().query(`UPDATE enquiries SET ${fields.join(', ')} WHERE id = ?`, values);
    const [rows] = await getPool().query('SELECT * FROM enquiries WHERE id = ?', [id]);
    if (rows.length === 0) {
      return res.status(404).json({ ok: false, message: 'Enquiry not found.' });
    }
    const actor = req.admin?.email;
    if (before) {
      if (status !== undefined && status !== before.status) {
        await logActivity(id, actor, 'status', `Status changed from ${before.status} to ${status}`);
      }
      if (notes !== undefined && String(notes) !== String(before.notes || '')) {
        await logActivity(id, actor, 'notes', notes ? `Notes updated: ${String(notes).slice(0, 200)}` : 'Notes cleared');
      }
      if (followUpDate !== undefined) {
        const was = formatDateOnly(before.follow_up_date);
        const next = followUpDate || '';
        if (was !== next) {
          await logActivity(id, actor, 'follow_up', next ? `Follow-up reminder set for ${next}` : 'Follow-up reminder cleared');
        }
      }
    }
    res.json({ ok: true, data: mapRow(rows[0]) });
  } catch (err) {
    console.error('PATCH /api/enquiries error:', err);
    res.status(500).json({ ok: false, message: 'Failed to update enquiry.' });
  }
});

app.get('/api/enquiries/:id/activity', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    if (!dbConnected) return res.json({ ok: true, data: [] });
    const [rows] = await getPool().query(
      'SELECT id, actor_email, action, detail, created_at FROM enquiry_activity WHERE enquiry_id = ? ORDER BY created_at DESC, id DESC LIMIT 100',
      [req.params.id]
    );
    res.json({
      ok: true,
      data: rows.map((r) => ({
        id: r.id,
        actor: r.actor_email,
        action: r.action,
        detail: r.detail || '',
        createdAt: r.created_at
      }))
    });
  } catch (err) {
    console.error('GET /api/enquiries/:id/activity error:', err);
    res.status(500).json({ ok: false, message: 'Failed to load activity history.' });
  }
});

app.delete('/api/enquiries/:id', requireAuth, requireRole('ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    if (!dbConnected) {
      const filtered = readFileEnquiries().filter((item) => item.id !== id);
      writeFileEnquiries(filtered);
      return res.json({ ok: true });
    }
    await getPool().query('DELETE FROM enquiries WHERE id = ?', [id]);
    await logActivity(id, req.admin?.email, 'deleted', 'Enquiry deleted');
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/enquiries error:', err);
    res.status(500).json({ ok: false, message: 'Failed to delete enquiry.' });
  }
});

const CLOUDINARY_FOLDER = 'The Scholar School';
const GALLERY_CACHE_TTL_MS = 5 * 60 * 1000;
let galleryCache = { data: null, expiresAt: 0 };

function invalidateGalleryCache() {
  galleryCache = { data: null, expiresAt: 0 };
}

function optimizeCloudinaryUrl(url, width = 900) {
  const str = String(url || '');
  if (!str.includes('res.cloudinary.com') || !str.includes('/image/upload/')) {
    return str;
  }
  const marker = '/image/upload/';
  const idx = str.indexOf(marker);
  const after = str.slice(idx + marker.length);
  if (after.startsWith('f_auto,') || after.startsWith('q_auto,')) {
    return str;
  }
  return `${str.slice(0, idx + marker.length)}f_auto,q_auto,w_${width},c_limit/${after}`;
}

function sanitizeContextValue(val) {
  return String(val || '').replace(/[|=]/g, ' ').trim();
}

function mapCloudinaryResource(r) {
  const custom = r.context?.custom || {};
  return {
    id: `cld-${r.public_id}`,
    category: custom.category || 'Annual Day',
    year: custom.year || '2025-2026',
    caption: custom.caption || '',
    src: optimizeCloudinaryUrl(r.secure_url, 900),
    fullSrc: optimizeCloudinaryUrl(r.secure_url, 1800),
    cloudinaryPublicId: r.public_id,
    width: r.width || 1280,
    height: r.height || 853,
    createdAt: r.created_at
  };
}

async function fetchFreshGalleryItems() {
  const items = [];
  const seenPublicIds = new Set();
  const seenUrls = new Set();

  if (dbConnected) {
    try {
      const [rows] = await getPool().query(
        'SELECT * FROM gallery_photos ORDER BY created_at DESC'
      );
      for (const r of rows) {
        if (r.cloudinary_public_id) seenPublicIds.add(r.cloudinary_public_id);
        if (r.src) seenUrls.add(r.src);
        items.push({
          id: r.id,
          category: r.category,
          year: r.year || '',
          caption: r.caption,
          src: optimizeCloudinaryUrl(r.src, 900),
          fullSrc: optimizeCloudinaryUrl(r.src, 1800),
          cloudinaryPublicId: r.cloudinary_public_id || '',
          width: r.width || 1280,
          height: r.height || 853,
          createdAt: r.created_at
        });
      }
    } catch (dbErr) {
      console.warn('Gallery MySQL read failed, using Cloudinary only:', dbErr.message);
    }
  }

  const resources = [];
  let nextCursor;
  let pages = 0;
  do {
    const cldRes = await cloudinary.api.resources_by_asset_folder(CLOUDINARY_FOLDER, {
      context: true,
      max_results: 500,
      ...(nextCursor ? { next_cursor: nextCursor } : {})
    });
    if (Array.isArray(cldRes?.resources)) resources.push(...cldRes.resources);
    nextCursor = cldRes?.next_cursor;
    pages += 1;
  } while (nextCursor && pages < 20);
  for (const r of resources) {
    if (seenPublicIds.has(r.public_id) || seenUrls.has(r.secure_url)) continue;
    items.push(mapCloudinaryResource(r));
  }

  items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return items;
}

app.get('/api/gallery', async (_req, res) => {
  try {
    if (galleryCache.data && Date.now() < galleryCache.expiresAt) {
      res.setHeader('Cache-Control', 'public, max-age=60');
      return res.json({ ok: true, data: galleryCache.data, cached: true });
    }

    const items = await fetchFreshGalleryItems();
    galleryCache = { data: items, expiresAt: Date.now() + GALLERY_CACHE_TTL_MS };
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ ok: true, data: items });
  } catch (err) {
    if (galleryCache.data) {
      return res.json({ ok: true, data: galleryCache.data, cached: true });
    }
    console.error('GET /api/gallery error:', err);
    res.status(500).json({ ok: false, message: 'Failed to load gallery.' });
  }
});

app.post(
  '/api/gallery',
  requireAuth,
  requireRole('ADMIN', 'SUPER_ADMIN'),
  express.json({ limit: '50mb' }),
  async (req, res) => {
  try {
    const { category, year, caption, src, width, height } = req.body || {};
    if (!category || !caption || !src) {
      return res.status(400).json({ ok: false, message: 'Category, caption, and image are required.' });
    }
    if (typeof src !== 'string' || !/^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(src)) {
      return res.status(400).json({ ok: false, message: 'Image must be a PNG, JPG, WebP, GIF or AVIF file.' });
    }

    const cleanCategory = String(category).trim();
    const cleanYear = String(year || '2025-2026').trim();
    const cleanCaption = String(caption).trim();

    let finalUrl = src;
    let publicId = '';
    let finalWidth = Number(width) || 1280;
    let finalHeight = Number(height) || 853;
    let createdAt = new Date().toISOString();

    const uploadRes = await cloudinary.uploader.upload(src, {
      asset_folder: CLOUDINARY_FOLDER,
      resource_type: 'image',
      tags: ['scholar-gallery', slugifySegment(cleanYear), slugifySegment(cleanCategory)],
      context: `year=${sanitizeContextValue(cleanYear)}|category=${sanitizeContextValue(cleanCategory)}|caption=${sanitizeContextValue(cleanCaption)}`
    });
    finalUrl = uploadRes.secure_url;
    publicId = uploadRes.public_id;
    if (uploadRes.width) finalWidth = uploadRes.width;
    if (uploadRes.height) finalHeight = uploadRes.height;
    if (uploadRes.created_at) createdAt = uploadRes.created_at;

    const id = dbConnected
      ? `gal-upload-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`
      : `cld-${publicId}`;

    if (dbConnected) {
      try {
        await getPool().query(
          `INSERT INTO gallery_photos (id, category, year, caption, src, cloudinary_public_id, width, height)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, cleanCategory, cleanYear, cleanCaption, finalUrl, publicId, finalWidth, finalHeight]
        );
      } catch (dbErr) {
        console.error('Gallery MySQL insert failed (image is in Cloudinary):', dbErr.message);
      }
    }

    invalidateGalleryCache();

    res.status(201).json({
      ok: true,
      data: {
        id,
        category: cleanCategory,
        year: cleanYear,
        caption: cleanCaption,
        src: optimizeCloudinaryUrl(finalUrl, 900),
        fullSrc: optimizeCloudinaryUrl(finalUrl, 1800),
        cloudinaryPublicId: publicId,
        width: finalWidth,
        height: finalHeight,
        createdAt
      }
    });
  } catch (err) {
    console.error('POST /api/gallery error:', err);
    res.status(500).json({ ok: false, message: 'Failed to upload gallery photo.' });
  }
});

app.delete('/api/gallery/:id', requireAuth, requireRole('ADMIN', 'SUPER_ADMIN'), async (req, res) => {
  try {
    const id = decodeURIComponent(req.params.id);
    let publicId = id.startsWith('cld-') ? id.slice(4) : '';

    if (dbConnected) {
      try {
        const [rows] = await getPool().query(
          'SELECT cloudinary_public_id FROM gallery_photos WHERE id = ?',
          [id]
        );
        if (rows[0]?.cloudinary_public_id) {
          publicId = rows[0].cloudinary_public_id;
        }
        await getPool().query('DELETE FROM gallery_photos WHERE id = ?', [id]);
      } catch (dbErr) {
        console.error('Gallery MySQL delete failed:', dbErr.message);
      }
    }

    if (publicId) {
      try {
        await cloudinary.uploader.destroy(publicId);
      } catch (cldErr) {
        console.error('Cloudinary destroy failed:', cldErr.message);
      }
    }
    invalidateGalleryCache();
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/gallery error:', err);
    res.status(500).json({ ok: false, message: 'Failed to delete gallery photo.' });
  }
});

const documentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Too many requests. Please try again later.' }
});
const SAFE_DOCUMENT_ID = /^[A-Za-z0-9_\-]{1,120}$/;

app.get('/api/documents/:publicId/pages', documentLimiter, async (req, res) => {
  try {
    const publicId = decodeURIComponent(req.params.publicId || '').trim().replace(/\.pdf$/i, '');
    if (!publicId || !SAFE_DOCUMENT_ID.test(publicId)) {
      return res.status(400).json({ ok: false, message: 'Valid document ID is required.' });
    }

    const info = await cloudinary.api.resource(publicId, { pages: true });
    const totalPages = Math.max(1, Number(info?.pages) || 1);
    const pages = Array.from({ length: totalPages }, (_, idx) =>
      cloudinary.url(publicId, {
        format: 'jpg',
        page: idx + 1,
        width: 1400,
        crop: 'limit',
        quality: 'auto',
        sign_url: true,
        secure: true
      })
    );

    res.json({ ok: true, totalPages, pages });
  } catch (err) {
    console.error('GET /api/documents/:publicId/pages error:', err);
    res.status(500).json({ ok: false, message: 'Failed to load document pages.' });
  }
});

app.get('/api/documents/:publicId', documentLimiter, async (req, res) => {
  try {
    const publicId = decodeURIComponent(req.params.publicId || '').trim().replace(/\.pdf$/i, '');
    if (!publicId || !SAFE_DOCUMENT_ID.test(publicId)) {
      return res.status(400).json({ ok: false, message: 'Valid document ID is required.' });
    }

    const signedUrl = cloudinary.utils.private_download_url(publicId, 'pdf', {
      resource_type: 'image',
      type: 'upload'
    });

    const upstream = await fetch(signedUrl);
    if (!upstream.ok) {
      return res.status(upstream.status).json({ ok: false, message: 'Unable to fetch document from Cloudinary.' });
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    const safeName = publicId.replace(/[^a-zA-Z0-9._-]+/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  } catch (err) {
    console.error('GET /api/documents/:publicId error:', err);
    res.status(500).json({ ok: false, message: 'Failed to load document.' });
  }
});

// Generic error handler: never leak stack traces or CORS internals to clients.
app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, message: 'Request body is too large.' });
  }
  if (err?.message === 'Origin not allowed by CORS') {
    return res.status(403).json({ ok: false, message: 'Origin not allowed.' });
  }
  console.error('Unhandled error:', err);
  return res.status(500).json({ ok: false, message: 'Something went wrong.' });
});

initDatabase()
  .then(() => {
    dbConnected = true;
    console.log('MySQL database connected.');
  })
  .catch((err) => {
    dbConnected = false;
    console.warn('MySQL unavailable, running with Cloudinary gallery storage:', err.message);
  })
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`API server running on http://localhost:${PORT}`);
      fetchFreshGalleryItems()
        .then((items) => {
          galleryCache = { data: items, expiresAt: Date.now() + GALLERY_CACHE_TTL_MS };
        })
        .catch(() => {});
    });
  });

