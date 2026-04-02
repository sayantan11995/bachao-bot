import pg from 'pg';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME || 'bachao',
  user: process.env.DB_USER || 'bachao_user',
  password: process.env.DB_PASSWORD,
  max: 10,
  idleTimeoutMillis: 30000,
});

export const db = {
  query: (text, params) => pool.query(text, params),
  getClient: () => pool.connect(),
};

// ── Run setup when called directly ──
const isMain = process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const sql = readFileSync(join(__dirname, 'setup.sql'), 'utf-8');

  try {
    await pool.query(sql);
    console.log('✅ Database schema created successfully');
    console.log('✅ Seed data (merchant mappings + SMS patterns) inserted');
  } catch (err) {
    if (err.message.includes('already exists')) {
      console.log('ℹ️  Schema already exists — skipping');
    } else {
      console.error('❌ Setup error:', err.message);
    }
  } finally {
    await pool.end();
  }
}

export default db;
