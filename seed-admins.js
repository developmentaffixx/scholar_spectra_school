// Loads admin-seed.sql (admin accounts, hashed passwords) into MySQL using backend/.env.
// Usage: npm run seed:admins
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase, getPool } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(__dirname, 'admin-seed.sql');

if (!fs.existsSync(file)) {
  console.error('admin-seed.sql not found. Create it first (see backend/README or ask the project owner).');
  process.exit(1);
}

await initDatabase(); // creates the database and tables if they are missing
const sql = fs.readFileSync(file, 'utf8');
const statements = sql
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
  .split(/;\s*(?:\n|$)/)
  .map((s) => s.trim())
  .filter((s) => s && !/^USE\s/i.test(s));

const pool = getPool();
for (const stmt of statements) {
  const [result] = await pool.query(stmt);
  console.log(`Processed ${result.affectedRows} admin account row(s); existing emails are left unchanged.`);
}
const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM admin_users');
console.log(`Admin accounts in database: ${total}`);
await pool.end();
