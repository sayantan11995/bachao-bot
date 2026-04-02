import db from '../db/client.js';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';

dayjs.extend(utc);
dayjs.extend(timezone);

// ── Save expense (user-scoped) ──
export async function saveExpense(userId, expense, source = 'manual') {
  const result = await db.query(
    `INSERT INTO expenses (user_id, amount, description, merchant, cat_l1, cat_l2, necessity_score, source, raw_message, receipt_text, spent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, amount, cat_l1, cat_l2, necessity_score`,
    [userId, expense.amount, expense.description, expense.merchant, expense.cat_l1,
     expense.cat_l2, expense.necessity_score, source, expense.rawMessage || null,
     expense.receiptText || null, expense.spent_at || new Date().toISOString()]
  );
  return result.rows[0];
}

// ── Today's spend ──
export async function getTodaySpend(userId, tz = 'Asia/Kolkata') {
  const start = dayjs().tz(tz).startOf('day').toISOString();
  const end = dayjs().tz(tz).endOf('day').toISOString();
  const r = await db.query(
    `SELECT COALESCE(SUM(amount),0) as total, COUNT(*) as count,
       COALESCE(SUM(CASE WHEN cat_l1='essential' THEN amount ELSE 0 END),0) as essential,
       COALESCE(SUM(CASE WHEN cat_l1='discretionary' THEN amount ELSE 0 END),0) as discretionary
     FROM expenses WHERE user_id=$1 AND spent_at>=$2 AND spent_at<=$3`,
    [userId, start, end]
  );
  return r.rows[0];
}

// ── Week spend ──
export async function getWeekSpend(userId, tz = 'Asia/Kolkata') {
  const start = dayjs().tz(tz).startOf('week').toISOString();
  const r = await db.query(
    `SELECT COALESCE(SUM(amount),0) as total, COUNT(*) as count
     FROM expenses WHERE user_id=$1 AND spent_at>=$2`,
    [userId, start]
  );
  return r.rows[0];
}

// ── Month spend with categories ──
export async function getMonthSpend(userId, tz = 'Asia/Kolkata') {
  const start = dayjs().tz(tz).startOf('month').toISOString();
  const totals = await db.query(
    `SELECT COALESCE(SUM(amount),0) as total, COUNT(*) as count,
       COALESCE(SUM(CASE WHEN cat_l1='essential' THEN amount ELSE 0 END),0) as essential,
       COALESCE(SUM(CASE WHEN cat_l1='discretionary' THEN amount ELSE 0 END),0) as discretionary,
       COALESCE(SUM(CASE WHEN cat_l1='investment' THEN amount ELSE 0 END),0) as investment,
       COALESCE(SUM(CASE WHEN cat_l1='debt' THEN amount ELSE 0 END),0) as debt
     FROM expenses WHERE user_id=$1 AND spent_at>=$2`,
    [userId, start]
  );
  const cats = await db.query(
    `SELECT cat_l2, cat_l1, SUM(amount) as total, COUNT(*) as count, AVG(necessity_score) as avg_necessity
     FROM expenses WHERE user_id=$1 AND spent_at>=$2
     GROUP BY cat_l2, cat_l1 ORDER BY total DESC`,
    [userId, start]
  );
  return {
    ...totals.rows[0],
    categories: cats.rows,
    daysElapsed: dayjs().tz(tz).date(),
    daysInMonth: dayjs().tz(tz).daysInMonth(),
  };
}

// ── Recent expenses ──
export async function getRecentExpenses(userId, limit = 10) {
  const r = await db.query(
    `SELECT id, amount, description, merchant, cat_l1, cat_l2, necessity_score, source, spent_at
     FROM expenses WHERE user_id=$1 ORDER BY spent_at DESC LIMIT $2`,
    [userId, limit]
  );
  return r.rows;
}

// ── Delete last expense ──
export async function deleteLastExpense(userId) {
  const r = await db.query(
    `DELETE FROM expenses WHERE id=(SELECT id FROM expenses WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1)
     RETURNING id, amount, description`,
    [userId]
  );
  return r.rows[0] || null;
}

// ── Top merchants ──
export async function getTopMerchants(userId, days = 30, limit = 10) {
  const since = dayjs().subtract(days, 'day').toISOString();
  const r = await db.query(
    `SELECT COALESCE(merchant,'Unknown') as merchant, SUM(amount) as total,
       COUNT(*) as times, AVG(necessity_score) as avg_necessity, cat_l2
     FROM expenses WHERE user_id=$1 AND spent_at>=$2 AND merchant IS NOT NULL
     GROUP BY merchant, cat_l2 ORDER BY total DESC LIMIT $3`,
    [userId, since, limit]
  );
  return r.rows;
}

// ── Avoidable expenses ──
export async function getAvoidableExpenses(userId, days = 30) {
  const since = dayjs().subtract(days, 'day').toISOString();
  const r = await db.query(
    `SELECT cat_l2, SUM(amount) as total, COUNT(*) as times, AVG(necessity_score) as avg_necessity
     FROM expenses WHERE user_id=$1 AND spent_at>=$2 AND necessity_score<0.4
     GROUP BY cat_l2 ORDER BY total DESC`,
    [userId, since]
  );
  return r.rows;
}

// ── Daily trend ──
export async function getDailyTrend(userId, tz = 'Asia/Kolkata') {
  const start = dayjs().tz(tz).startOf('month').toISOString();
  const r = await db.query(
    `SELECT DATE(spent_at AT TIME ZONE $3) as day, SUM(amount) as total,
       SUM(CASE WHEN cat_l1='discretionary' THEN amount ELSE 0 END) as discretionary
     FROM expenses WHERE user_id=$1 AND spent_at>=$2
     GROUP BY DATE(spent_at AT TIME ZONE $3) ORDER BY day`,
    [userId, start, tz]
  );
  return r.rows;
}
