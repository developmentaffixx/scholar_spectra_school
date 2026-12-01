import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { v2 as cloudinary } from 'cloudinary';
import { initDatabase, getPool } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENQUIRIES_FILE = path.join(__dirname, 'data', 'enquiries.json');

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

dotenv.config({ path: path.join(__dirname, '.env') });

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME || 'lt9jej2p',
  api_key: process.env.CLOUDINARY_API_KEY || '552444441843592',
  api_secret: process.env.CLOUDINARY_API_SECRET || 'LXJztSeGkLsPrKT2_8PNztAdGgU'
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

app.use(cors());
app.use(express.json({ limit: '50mb' }));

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
    createdAt: row.created_at
  };
}

let dbConnected = false;

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, database: dbConnected ? 'mysql' : 'cloudinary-only' });
});

app.post('/api/admin/login', (req, res) => {
  const { email, password } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  const superEmail = process.env.VITE_SUPER_ADMIN_EMAIL || 'admin@thescholarschool.org.in';
  const superPass = process.env.VITE_SUPER_ADMIN_PASSWORD || 'ScholarAdmin@2027';

  const galleryEmail = process.env.VITE_GALLERY_ADMIN_EMAIL || 'developmentaffixxjr@gmail.com';
  const galleryPass = process.env.VITE_GALLERY_ADMIN_PASSWORD || 'Harish@123';

  if (cleanEmail === superEmail.toLowerCase() && cleanPass === superPass) {
    return res.json({ ok: true, role: 'SUPER_ADMIN', email: superEmail });
  }

  if (cleanEmail === galleryEmail.toLowerCase() && cleanPass === galleryPass) {
    return res.json({ ok: true, role: 'GALLERY_ADMIN', email: galleryEmail });
  }

  return res.status(401).json({ ok: false, message: 'Invalid login credentials.' });
});

app.get('/api/enquiries', async (_req, res) => {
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
  } catch {
    const rows = readFileEnquiries().sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
    res.json({ ok: true, data: rows });
  }
});

app.post('/api/enquiries', async (req, res) => {
  try {
    const { parentName, phone, email, grade, message, source } = req.body || {};
    if (!parentName || !phone) {
      return res.status(400).json({ ok: false, message: 'Parent name and phone are required.' });
    }

    const cleanRecord = {
      parentName: String(parentName).trim(),
      phone: String(phone).trim(),
      email: String(email || '').trim(),
      grade: String(grade || '').trim(),
      source: String(source || 'Apply for Admission (2027–28)').trim(),
      message: String(message || '').trim()
    };

    if (!dbConnected) {
      const existing = readFileEnquiries();
      const id = `TSS-2027-${String(existing.length + 1).padStart(3, '0')}-${Math.floor(100 + Math.random() * 900)}`;
      const record = {
        id,
        ...cleanRecord,
        status: 'New',
        notes: '',
        createdAt: new Date().toISOString()
      };
      writeFileEnquiries([record, ...existing]);
      return res.status(201).json({ ok: true, data: record });
    }

    const pool = getPool();
    const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM enquiries');
    const id = `TSS-2027-${String(Number(total) + 1).padStart(3, '0')}-${Math.floor(100 + Math.random() * 900)}`;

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

    const [createdRows] = await pool.query('SELECT * FROM enquiries WHERE id = ?', [id]);
    res.status(201).json({ ok: true, data: mapRow(createdRows[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.patch('/api/enquiries/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body || {};

    if (!dbConnected) {
      const existing = readFileEnquiries();
      const idx = existing.findIndex((item) => item.id === id);
      if (idx === -1) {
        return res.status(404).json({ ok: false, message: 'Enquiry not found.' });
      }
      if (status !== undefined) existing[idx].status = status;
      if (notes !== undefined) existing[idx].notes = notes;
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

    if (fields.length === 0) {
      return res.status(400).json({ ok: false, message: 'No fields to update.' });
    }

    values.push(id);
    await getPool().query(`UPDATE enquiries SET ${fields.join(', ')} WHERE id = ?`, values);
    const [rows] = await getPool().query('SELECT * FROM enquiries WHERE id = ?', [id]);
    if (rows.length === 0) {
      return res.status(404).json({ ok: false, message: 'Enquiry not found.' });
    }
    res.json({ ok: true, data: mapRow(rows[0]) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.delete('/api/enquiries/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (!dbConnected) {
      const filtered = readFileEnquiries().filter((item) => item.id !== id);
      writeFileEnquiries(filtered);
      return res.json({ ok: true });
    }
    await getPool().query('DELETE FROM enquiries WHERE id = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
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
    } catch {
      // Ignore MySQL read error and fall back to Cloudinary
    }
  }

  const cldRes = await cloudinary.api.resources_by_asset_folder(CLOUDINARY_FOLDER, {
    context: true,
    max_results: 100
  });
  const resources = Array.isArray(cldRes?.resources) ? cldRes.resources : [];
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
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/gallery', async (req, res) => {
  try {
    const { category, year, caption, src, width, height } = req.body || {};
    if (!category || !caption || !src) {
      return res.status(400).json({ ok: false, message: 'Category, caption, and image are required.' });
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
      } catch {
        // Cloudinary upload succeeded; return record even if MySQL insert fails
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
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.delete('/api/gallery/:id', async (req, res) => {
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
      } catch {
        // Ignore MySQL delete errors
      }
    }

    if (publicId) {
      try {
        await cloudinary.uploader.destroy(publicId);
      } catch {
        // Continue even if Cloudinary cleanup fails
      }
    }
    invalidateGalleryCache();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.get('/api/documents/:publicId/pages', async (req, res) => {
  try {
    const publicId = decodeURIComponent(req.params.publicId || '').trim().replace(/\.pdf$/i, '');
    if (!publicId) {
      return res.status(400).json({ ok: false, message: 'Document ID is required.' });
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
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.get('/api/documents/:publicId', async (req, res) => {
  try {
    const publicId = decodeURIComponent(req.params.publicId || '').trim().replace(/\.pdf$/i, '');
    if (!publicId) {
      return res.status(400).json({ ok: false, message: 'Document ID is required.' });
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
    res.status(500).json({ ok: false, message: err.message });
  }
});

app.post('/api/send-admission-email', async (req, res) => {
  try {
    const { subject, replyTo, html } = req.body || {};
    if (!subject || !html) {
      return res.status(400).json({ ok: false, message: 'Subject and HTML body are required.' });
    }

    const smtpUser = process.env.SMTP_USER || 'developmentaffixxjr@gmail.com';
    const smtpPass = process.env.SMTP_PASS;
    const mailTo = process.env.MAIL_TO || smtpUser;

    if (!smtpPass) {
      return res.status(500).json({ ok: false, message: 'SMTP_PASS is not configured.' });
    }

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: smtpUser,
        pass: smtpPass
      }
    });

    await transporter.sendMail({
      from: `"The Scholar School" <${smtpUser}>`,
      to: mailTo,
      ...(replyTo ? { replyTo } : {}),
      subject,
      html
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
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

