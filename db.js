import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function hashPasswordString(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const DB_CONFIG = {
  host: process.env.MYSQL_HOST || 'localhost',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'the_scholar_school'
};

let pool = null;

export async function initDatabase() {
  const bootstrapConn = await mysql.createConnection({
    host: DB_CONFIG.host,
    port: DB_CONFIG.port,
    user: DB_CONFIG.user,
    password: DB_CONFIG.password
  });

  await bootstrapConn.query(
    `CREATE DATABASE IF NOT EXISTS \`${DB_CONFIG.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await bootstrapConn.end();

  pool = mysql.createPool({
    ...DB_CONFIG,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
  });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS enquiries (
      id VARCHAR(32) PRIMARY KEY,
      parent_name VARCHAR(150) NOT NULL,
      phone VARCHAR(40) NOT NULL,
      email VARCHAR(160) DEFAULT '',
      grade VARCHAR(120) NOT NULL,
      source VARCHAR(120) DEFAULT 'Apply for Admission (2027–28)',
      message TEXT,
      status ENUM('New', 'Contacted', 'Visit Scheduled', 'Admitted', 'Closed') DEFAULT 'New',
      notes TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS enquiry_activity (
      id INT AUTO_INCREMENT PRIMARY KEY,
      enquiry_id VARCHAR(32) NOT NULL,
      actor_email VARCHAR(160) NOT NULL DEFAULT 'system',
      action VARCHAR(40) NOT NULL,
      detail VARCHAR(500) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_activity_enquiry (enquiry_id, created_at)
    )
  `);

  try {
    await pool.query('ALTER TABLE enquiries ADD COLUMN follow_up_date DATE NULL');
  } catch {
    // Column already exists
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS gallery_photos (
      id VARCHAR(40) PRIMARY KEY,
      category VARCHAR(80) NOT NULL,
      year VARCHAR(16) DEFAULT '',
      caption VARCHAR(200) NOT NULL,
      src LONGTEXT NOT NULL,
      cloudinary_public_id VARCHAR(255) DEFAULT '',
      width INT DEFAULT 1280,
      height INT DEFAULT 853,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_otps (
      email VARCHAR(160) PRIMARY KEY,
      code_hash CHAR(64) NOT NULL,
      expires_at BIGINT NOT NULL,
      attempts INT NOT NULL DEFAULT 0
    )
  `);

  // Gallery rows store a Cloudinary URL, so LONGTEXT is wasteful. Shrink it only when it is
  // safe: if any old row still holds a huge inline image, the column is left as it is.
  try {
    const [[{ longest }]] = await pool.query('SELECT COALESCE(MAX(CHAR_LENGTH(src)), 0) AS longest FROM gallery_photos');
    if (Number(longest) <= 1000) {
      await pool.query('ALTER TABLE gallery_photos MODIFY src VARCHAR(1000) NOT NULL');
    }
  } catch (err) {
    console.warn('Skipped gallery_photos.src migration:', err.message);
  }

  try {
    await pool.query(`ALTER TABLE gallery_photos ADD COLUMN year VARCHAR(16) DEFAULT ''`);
  } catch {
    // Column already exists
  }

  try {
    await pool.query(`ALTER TABLE gallery_photos ADD COLUMN cloudinary_public_id VARCHAR(255) DEFAULT ''`);
  } catch {
    // Column already exists
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(160) NOT NULL UNIQUE,
      role ENUM('ADMIN', 'SUPER_ADMIN') NOT NULL DEFAULT 'SUPER_ADMIN',
      password_hash VARCHAR(255) NOT NULL,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  const [[{ total: adminCount }]] = await pool.query('SELECT COUNT(*) AS total FROM admin_users');
  if (Number(adminCount) === 0) {
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
    const superAdminPass = process.env.SUPER_ADMIN_PASSWORD;
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPass = process.env.ADMIN_PASSWORD;

    if (superAdminEmail && superAdminPass) {
      await pool.query(
        'INSERT INTO admin_users (email, role, password_hash) VALUES (?, ?, ?)',
        [superAdminEmail.trim().toLowerCase(), 'SUPER_ADMIN', hashPasswordString(superAdminPass)]
      );
    }
    if (adminEmail && adminPass) {
      await pool.query(
        'INSERT INTO admin_users (email, role, password_hash) VALUES (?, ?, ?)',
        [adminEmail.trim().toLowerCase(), 'ADMIN', hashPasswordString(adminPass)]
      );
    }
  }

  return pool;
}

export function getPool() {
  if (!pool) {
    throw new Error('MySQL pool has not been initialized yet.');
  }
  return pool;
}

