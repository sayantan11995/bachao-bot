import db from '../db/client.js';

// ── Get or create user by WhatsApp phone ID ──
// phone format from whatsapp-web.js: "919876543210@c.us"
export async function getOrCreateUser(phone, pushName) {
  // Try to find existing user
  let result = await db.query('SELECT * FROM users WHERE phone = $1', [phone]);

  if (result.rows.length > 0) {
    // Update last active
    await db.query('UPDATE users SET last_active = NOW() WHERE id = $1', [result.rows[0].id]);
    return result.rows[0];
  }

  // Create new user
  result = await db.query(
    `INSERT INTO users (phone, name, status) VALUES ($1, $2, 'onboarding') RETURNING *`,
    [phone, pushName || null]
  );

  return result.rows[0];
}

// ── Complete onboarding ──
export async function completeOnboarding(userId, { name, income, city, dailyBudget }) {
  const result = await db.query(
    `UPDATE users SET
       name = COALESCE($2, name),
       monthly_income = COALESCE($3, monthly_income),
       city = COALESCE($4, city),
       daily_budget = $5,
       status = 'active'
     WHERE id = $1
     RETURNING *`,
    [userId, name, income, city, dailyBudget]
  );
  return result.rows[0];
}

// ── Update single field ──
export async function updateUser(userId, field, value) {
  const allowed = ['name', 'monthly_income', 'daily_budget', 'city', 'status'];
  if (!allowed.includes(field)) throw new Error('Invalid field');

  const result = await db.query(
    `UPDATE users SET ${field} = $2 WHERE id = $1 RETURNING *`,
    [userId, value]
  );
  return result.rows[0];
}

// ── Get user's effective daily budget ──
export async function getUserDailyBudget(user) {
  // Priority: explicit daily budget > auto-calculated from income
  if (user.daily_budget) return parseFloat(user.daily_budget);
  const income = parseFloat(user.monthly_income || 50000);
  return Math.round((income * 0.5) / 30); // 50% discretionary
}

// ── Get all active users (for scheduled reports) ──
export async function getActiveUsers() {
  const result = await db.query(
    `SELECT * FROM users WHERE status = 'active' ORDER BY id`
  );
  return result.rows;
}

// ── Onboarding state machine ──
// Returns the next question to ask, or null if onboarding is complete
const onboardingSteps = [
  {
    field: 'name',
    question: `👋 Welcome to *BachaoBot* — your AI savings coach!\n\nI'll help you track expenses and find smart ways to save. Let's set up your profile.\n\nWhat's your name?`,
    parse: (text) => text.trim().substring(0, 100),
    validate: (v) => v.length >= 2,
    error: 'Please enter a valid name (at least 2 characters).',
  },
  {
    field: 'monthly_income',
    question: (name) => `Nice to meet you, *${name}*! 🙌\n\nWhat's your approximate monthly income (in ₹)?\n\n_Just type the number, e.g., 50000_`,
    parse: (text) => parseFloat(text.replace(/[^0-9.]/g, '')),
    validate: (v) => v >= 1000 && v <= 100000000,
    error: 'Please enter a valid monthly income between ₹1,000 and ₹10,00,00,000.',
  },
  {
    field: 'city',
    question: `Which city do you live in? 🏙️\n\n_This helps me understand local spending patterns_`,
    parse: (text) => text.trim().substring(0, 60),
    validate: (v) => v.length >= 2,
    error: 'Please enter a valid city name.',
  },
  {
    field: 'daily_budget',
    question: (_, income) => {
      const suggested = Math.round((income * 0.5) / 30);
      return `What's your ideal daily spending budget? 💰\n\nBased on your income, I'd suggest *₹${suggested.toLocaleString('en-IN')}*\n\n_Type a number, or just say "ok" to accept my suggestion_`;
    },
    parse: (text, income) => {
      if (['ok', 'yes', 'sure', 'haan', 'theek'].includes(text.toLowerCase().trim())) {
        return Math.round((income * 0.5) / 30);
      }
      return parseFloat(text.replace(/[^0-9.]/g, ''));
    },
    validate: (v) => v >= 100 && v <= 1000000,
    error: 'Please enter a valid daily budget between ₹100 and ₹10,00,000.',
  },
];

// Track which onboarding step each user is on (in-memory, resets on restart)
const onboardingState = new Map(); // phone -> { step: number, data: {} }

export function getOnboardingStep(phone) {
  return onboardingState.get(phone) || { step: 0, data: {} };
}

export function setOnboardingStep(phone, step, data) {
  onboardingState.set(phone, { step, data });
}

export function clearOnboarding(phone) {
  onboardingState.delete(phone);
}

export { onboardingSteps };
