import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

  return pool;
}

export function getPool() {
  if (!pool) {
    throw new Error('MySQL pool has not been initialized yet.');
  }
  return pool;
}

