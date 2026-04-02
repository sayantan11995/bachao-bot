import express from 'express';
import { parseBankSMS } from '../services/parser.js';
import { saveExpense, getTodaySpend } from '../services/expenses.js';
import { getOrCreateUser, getUserDailyBudget } from '../services/users.js';

const router = express.Router();

// POST /sms — Receives forwarded bank SMS
// Body: { "sender": "HDFCBK", "body": "Rs 450...", "phone": "919876543210", "timestamp": "..." }
router.post('/sms', async (req, res) => {
  const { sender, body, phone, timestamp } = req.body;
  if (!body) return res.status(400).json({ error: 'Missing SMS body' });

  // phone identifies which user this SMS belongs to
  // If no phone provided, we can't route to a user
  if (!phone) return res.status(400).json({ error: 'Missing phone number. Add your phone (e.g., 919876543210) so we know whose expense this is.' });

  const waPhone = phone.includes('@') ? phone : `${phone}@c.us`;
  console.log(`📱 SMS from ${sender || '?'} for ${phone}: ${body.substring(0, 60)}...`);

  try {
    const user = await getOrCreateUser(waPhone, null);
    if (user.status === 'onboarding') {
      return res.json({ status: 'skipped', reason: 'User has not completed onboarding yet' });
    }

    const parsed = await parseBankSMS(body, sender);
    if (!parsed || parsed.amount <= 0) {
      return res.json({ status: 'skipped', reason: 'Not a debit transaction' });
    }

    parsed.rawMessage = body;
    parsed.spent_at = timestamp || new Date().toISOString();
    const saved = await saveExpense(user.id, parsed, 'sms_auto');

    const today = await getTodaySpend(user.id);
    const budget = await getUserDailyBudget(user);
    const isOver = parseFloat(today.total) > budget;

    // Notify via WhatsApp if available
    if (global.notifyUser) {
      const msg = `🏦 Auto-detected: ₹${parsed.amount} at *${parsed.merchant || 'unknown'}* (${parsed.cat_l2})\n📊 Today: ₹${parseFloat(today.total)} / ₹${budget}${isOver ? ' ⚠️ Over!' : ''}`;
      global.notifyUser(waPhone, msg);
    }

    res.json({ status: 'saved', expense: { id: saved.id, amount: parsed.amount, category: parsed.cat_l2 }, today: { total: parseFloat(today.total), budget, overBudget: isOver } });
  } catch (err) {
    console.error('SMS error:', err.message);
    res.status(500).json({ error: 'Processing failed' });
  }
});

router.get('/health', (_, res) => res.json({ status: 'ok', service: 'bachao-sms-v2' }));

export default router;
