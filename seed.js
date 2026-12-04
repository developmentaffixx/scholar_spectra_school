// Loads sample-data.sql into MySQL using the connection settings in backend/.env.
// Usage: npm run seed
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase, getPool } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await initDatabase(); // creates the database and tables if they are missing
const sql = fs.readFileSync(path.join(__dirname, 'sample-data.sql'), 'utf8');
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
  console.log(`Inserted ${result.affectedRows} new row(s).`);
}
const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM enquiries WHERE id LIKE 'TSS-SAMPLE-%'`);
console.log(`Sample enquiries in database: ${total}`);
await pool.end();
