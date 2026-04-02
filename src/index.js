import pkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = pkg;
import qrcode from 'qrcode-terminal';
import express from 'express';
import cron from 'node-cron';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import dotenv from 'dotenv';

dotenv.config();
dayjs.extend(utc);
dayjs.extend(timezone);

import { config } from './config.js';
import db from './db/client.js';
import { parseExpenseMessage, learnMerchant } from './services/parser.js';
import {
  getOrCreateUser, getUserDailyBudget, completeOnboarding,
  updateUser, getActiveUsers,
  onboardingSteps, getOnboardingStep, setOnboardingStep, clearOnboarding,
} from './services/users.js';
import {
  saveExpense, getTodaySpend, getWeekSpend, getMonthSpend,
  getRecentExpenses, deleteLastExpense, getTopMerchants, getAvoidableExpenses,
} from './services/expenses.js';
import {
  generateWeeklyReport, generateBudgetAlert, generateAck, answerSpendingQuestion,
} from './services/coach.js';
import { processReceipt, formatReceiptResult } from './services/receipt.js';
import smsRoutes from './routes/sms.js';

// ════════════════════════════════════════════
// Express API
// ════════════════════════════════════════════
const app = express();
app.use(express.json());
app.use('/api', smsRoutes);
app.listen(config.apiPort, () => {
  console.log(`🌐 SMS API on port ${config.apiPort}`);
});

// ════════════════════════════════════════════
// WhatsApp Client
// ════════════════════════════════════════════
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: './.wwebjs_auth' }),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
           '--disable-accelerated-2d-canvas', '--disable-gpu', '--single-process'],
  },
});

client.on('qr', (qr) => {
  console.log('\n📱 Scan this QR with WhatsApp:\n');
  qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
  console.log('\n✅ BachaoBot v2 (Multi-user) is ready!');
  console.log('👥 Anyone can message this number to start tracking expenses.\n');
});

// ── Global notify function for SMS route ──
global.notifyUser = async (phone, message) => {
  try {
    const chatId = phone.includes('@') ? phone : `${phone}@c.us`;
    await client.sendMessage(chatId, message);
  } catch (e) {
    console.error('Notify error:', e.message);
  }
};

// ════════════════════════════════════════════
// Message Handler
// ════════════════════════════════════════════
client.on('message', async (msg) => {
  // Skip group messages
  if (msg.from.includes('@g.us')) return;
  // Skip status updates
  if (msg.from === 'status@broadcast') return;

  const phone = msg.from; // e.g., "919876543210@c.us"
  const text = (msg.body || '').trim();

  try {
    // ── Get or create user ──
    const contact = await msg.getContact();
    const user = await getOrCreateUser(phone, contact?.pushname || contact?.name);

    // ── Handle onboarding ──
    if (user.status === 'onboarding') {
      await handleOnboarding(msg, user, text);
      return;
    }

    // ── Handle image (receipt OCR) ──
    if (msg.hasMedia) {
      await handleReceiptPhoto(msg, user);
      return;
    }

    if (!text) return;
    const lower = text.toLowerCase();

    // ── Commands ──
    if (['help', 'madad', '?'].includes(lower)) { await msg.reply(formatHelp(user)); return; }
    if (['today', 'aaj'].includes(lower)) { await msg.reply(await formatToday(user)); return; }
    if (['week', 'hafta'].includes(lower)) { await msg.reply(await formatWeek(user)); return; }
    if (['month', 'mahina'].includes(lower)) { await msg.reply(await formatMonth(user)); return; }
    if (['recent', 'haal', 'last'].includes(lower)) { await msg.reply(await formatRecent(user)); return; }
    if (['top', 'merchants'].includes(lower)) { await msg.reply(await formatTopMerchants(user)); return; }
    if (['waste', 'avoidable', 'cut', 'luxury'].includes(lower)) { await msg.reply(await formatAvoidable(user)); return; }

    if (['report', 'analysis', 'savings'].includes(lower)) {
      await msg.reply('🧠 Analyzing your spending...');
      const report = await generateWeeklyReport(user);
      await msg.reply(report);
      return;
    }

    if (['undo', 'delete'].includes(lower)) {
      const d = await deleteLastExpense(user.id);
      await msg.reply(d ? `🗑️ Deleted: ₹${d.amount} — ${d.description}` : 'Nothing to delete.');
      return;
    }

    if (lower.startsWith('budget')) {
      const amt = parseFloat(text.replace(/[^0-9.]/g, ''));
      if (amt > 0) {
        await updateUser(user.id, 'daily_budget', amt);
        await msg.reply(`✅ Daily budget set to *₹${amt}*`);
      } else {
        const b = await getUserDailyBudget(user);
        await msg.reply(`📊 Your daily budget: *₹${b}*\n\nTo change: \`budget 1000\``);
      }
      return;
    }

    if (lower.startsWith('income')) {
      const amt = parseFloat(text.replace(/[^0-9.]/g, ''));
      if (amt > 0) {
        await updateUser(user.id, 'monthly_income', amt);
        await msg.reply(`✅ Monthly income updated to *₹${amt.toLocaleString('en-IN')}*`);
      }
      return;
    }

    if (lower.startsWith('ask ') || lower.startsWith('q ')) {
      await msg.reply('🤔 Thinking...');
      const answer = await answerSpendingQuestion(user, text.substring(text.indexOf(' ') + 1));
      await msg.reply(answer);
      return;
    }

    if (lower === 'profile' || lower === 'me') {
      const b = await getUserDailyBudget(user);
      await msg.reply(
        `👤 *Your Profile*\n\n` +
        `Name: ${user.name || 'Not set'}\n` +
        `Income: ₹${parseFloat(user.monthly_income).toLocaleString('en-IN')}/month\n` +
        `Daily budget: ₹${b}\n` +
        `City: ${user.city || 'Not set'}\n` +
        `Member since: ${dayjs(user.joined_at).format('DD MMM YYYY')}\n\n` +
        `_Update: \`income 60000\` or \`budget 1000\`_`
      );
      return;
    }

    // ── Default: log expense ──
    const looksLikeExpense = /^[\d₹]/.test(text) || /(?:spent|paid|bought|ordered|₹|rs|inr)/i.test(text);

    if (looksLikeExpense || text.length < 100) {
      const parsed = await parseExpenseMessage(text);
      if (parsed.amount <= 0) {
        const answer = await answerSpendingQuestion(user, text);
        await msg.reply(answer);
        return;
      }

      parsed.rawMessage = text;
      const saved = await saveExpense(user.id, parsed, 'manual');
      const today = await getTodaySpend(user.id);
      const budget = await getUserDailyBudget(user);
      const ack = generateAck({ ...parsed, id: saved.id }, parseFloat(today.total), budget);
      await msg.reply(ack);

      if (parseFloat(today.total) > budget) {
        const alert = await generateBudgetAlert(parseFloat(today.total), budget, parsed);
        if (alert) setTimeout(() => msg.reply(alert), 1500);
      }
      if (parsed.merchant) await learnMerchant(parsed);
      return;
    }

    // Fallback: AI question
    const answer = await answerSpendingQuestion(user, text);
    await msg.reply(answer);
  } catch (err) {
    console.error(`Error [${phone}]:`, err);
    await msg.reply('⚠️ Something went wrong. Try again.');
  }
});

// ════════════════════════════════════════════
// Onboarding Flow
// ════════════════════════════════════════════
async function handleOnboarding(msg, user, text) {
  const phone = msg.from;
  const state = getOnboardingStep(phone);
  const step = onboardingSteps[state.step];

  if (!step) {
    // Should not happen — force complete
    await completeOnboarding(user.id, state.data);
    clearOnboarding(phone);
    await msg.reply('✅ You\'re all set! Start logging: just type an expense like `200 chai`');
    return;
  }

  // First interaction — send welcome question
  if (state.step === 0 && !state.data.asked) {
    setOnboardingStep(phone, 0, { ...state.data, asked: true });
    const question = typeof step.question === 'function' ? step.question() : step.question;
    await msg.reply(question);
    return;
  }

  // Process answer
  const parsed = step.parse(text, state.data.monthly_income);
  if (!step.validate(parsed)) {
    await msg.reply(step.error);
    return;
  }

  // Save answer
  const newData = { ...state.data, [step.field]: parsed };
  const nextStep = state.step + 1;

  if (nextStep >= onboardingSteps.length) {
    // Onboarding complete
    await completeOnboarding(user.id, {
      name: newData.name,
      income: newData.monthly_income,
      city: newData.city,
      dailyBudget: newData.daily_budget,
    });
    clearOnboarding(phone);

    await msg.reply(
      `🎉 All set, *${newData.name}*!\n\n` +
      `💰 Income: ₹${newData.monthly_income.toLocaleString('en-IN')}/month\n` +
      `📊 Daily budget: ₹${newData.daily_budget.toLocaleString('en-IN')}\n` +
      `🏙️ City: ${newData.city}\n\n` +
      `Start tracking! Just type your expenses:\n` +
      `• \`200 chai\`\n` +
      `• \`auto office 80\`\n` +
      `• \`swiggy 450 dinner\`\n` +
      `• Send a receipt photo 📷\n\n` +
      `Type \`help\` for all commands.`
    );
    return;
  }

  // Move to next step
  setOnboardingStep(phone, nextStep, { ...newData, asked: true });
  const nextQuestion = onboardingSteps[nextStep];
  const q = typeof nextQuestion.question === 'function'
    ? nextQuestion.question(newData.name, newData.monthly_income)
    : nextQuestion.question;
  await msg.reply(q);
}

// ════════════════════════════════════════════
// Receipt Photo Handler
// ════════════════════════════════════════════
async function handleReceiptPhoto(msg, user) {
  try {
    await msg.reply('📷 Processing receipt...');

    const media = await msg.downloadMedia();
    if (!media || !media.mimetype?.startsWith('image/')) {
      await msg.reply('Please send a photo of a receipt or bill.');
      return;
    }

    const imageBuffer = Buffer.from(media.data, 'base64');
    const result = await processReceipt(imageBuffer, media.mimetype);

    if (!result.success) {
      await msg.reply(formatReceiptResult(result));
      return;
    }

    // Save each expense from the receipt
    const budget = await getUserDailyBudget(user);
    let totalSaved = 0;

    for (const item of result.expenses) {
      const parsed = await parseExpenseMessage(
        `${item.amount} ${item.merchant || ''} ${item.description || ''}`
      );
      parsed.amount = item.amount;
      parsed.receiptText = result.ocrText?.substring(0, 500);
      if (item.merchant) parsed.merchant = item.merchant.toLowerCase();
      await saveExpense(user.id, parsed, 'photo');
      if (parsed.merchant) await learnMerchant(parsed);
      totalSaved += item.amount;
    }

    // Send result + today's status
    const today = await getTodaySpend(user.id);
    let response = formatReceiptResult(result);
    response += `\n\n📊 Today: ₹${parseFloat(today.total)} / ₹${budget}`;
    if (parseFloat(today.total) > budget) {
      response += ` ⚠️ Over budget!`;
    }

    await msg.reply(response);
  } catch (err) {
    console.error('Receipt error:', err);
    await msg.reply('⚠️ Could not process the image. Try a clearer photo.');
  }
}

// ════════════════════════════════════════════
// Formatters (per-user)
// ════════════════════════════════════════════
function formatHelp(user) {
  return `🏦 *BachaoBot* — Hi ${user.name || 'there'}!\n\n` +
    `*Log expenses:*\n` +
    `• Type: \`200 chai\` or \`spent 500 swiggy\`\n` +
    `• Send a 📷 *receipt photo* for auto-scan\n\n` +
    `*Commands:*\n` +
    `📊 \`today\` — Today's spending\n` +
    `📅 \`week\` — Weekly summary\n` +
    `🗓️ \`month\` — Monthly overview\n` +
    `📜 \`recent\` — Last 10 expenses\n` +
    `🧠 \`report\` — AI savings analysis\n` +
    `🏪 \`top\` — Top merchants\n` +
    `🗑️ \`waste\` — Avoidable expenses\n` +
    `↩️ \`undo\` — Delete last entry\n` +
    `💰 \`budget 800\` — Set daily budget\n` +
    `💼 \`income 60000\` — Update income\n` +
    `👤 \`profile\` — View your profile\n` +
    `❓ \`ask [question]\` — Ask about spending\n\n` +
    `_Examples: \`450 zomato dinner\`, \`rent 15000\`, \`auto office 80\`_`;
}

async function formatToday(user) {
  const data = await getTodaySpend(user.id);
  const budget = await getUserDailyBudget(user);
  const total = parseFloat(data.total);
  const remaining = budget - total;
  const pct = Math.round((total / budget) * 100);
  const filled = Math.min(10, Math.round((total / budget) * 10));
  const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
  const status = pct <= 50 ? '🟢 On track' : pct <= 80 ? '🟡 Watch out' : pct <= 100 ? '🟠 Near limit' : '🔴 Over budget!';

  return `📊 *Today* — ${user.name || ''}\n\n${bar} ${pct}%\n` +
    `💰 Spent: *₹${total.toLocaleString('en-IN')}* / ₹${budget.toLocaleString('en-IN')}\n` +
    `${remaining >= 0 ? `✅ Remaining: ₹${remaining.toLocaleString('en-IN')}` : `⚠️ Over: ₹${Math.abs(remaining).toLocaleString('en-IN')}`}\n` +
    `${status}\n\nEssential: ₹${parseFloat(data.essential).toLocaleString('en-IN')} | Discretionary: ₹${parseFloat(data.discretionary).toLocaleString('en-IN')}`;
}

async function formatWeek(user) {
  const data = await getWeekSpend(user.id);
  const budget = await getUserDailyBudget(user);
  const total = parseFloat(data.total);
  return `📅 *This Week*\n\n💰 Total: *₹${total.toLocaleString('en-IN')}* / ₹${(budget * 7).toLocaleString('en-IN')}\n📝 Transactions: ${data.count}\n📊 Daily avg: ₹${data.count > 0 ? Math.round(total / Math.min(7, dayjs().day() || 7)).toLocaleString('en-IN') : 0}\n\nType \`report\` for AI analysis.`;
}

async function formatMonth(user) {
  const data = await getMonthSpend(user.id);
  const income = parseFloat(user.monthly_income || 50000);
  const total = parseFloat(data.total);
  const rate = (((income - total) / income) * 100).toFixed(1);
  const cats = data.categories.slice(0, 8).map(c =>
    `  ${c.cat_l1 === 'essential' ? '🟢' : '🟡'} ${c.cat_l2}: ₹${parseFloat(c.total).toLocaleString('en-IN')} (${c.count}x)`
  ).join('\n');

  return `🗓️ *Month* (Day ${data.daysElapsed}/${data.daysInMonth})\n\n` +
    `💰 Total: *₹${total.toLocaleString('en-IN')}*\n🟢 Essential: ₹${parseFloat(data.essential).toLocaleString('en-IN')}\n🟡 Discretionary: ₹${parseFloat(data.discretionary).toLocaleString('en-IN')}\n` +
    `💼 Income: ₹${income.toLocaleString('en-IN')}\n📈 Savings rate: *${rate}%*\n\n*Categories:*\n${cats || '  No data yet'}\n\nProjected: ₹${Math.round((total / data.daysElapsed) * data.daysInMonth).toLocaleString('en-IN')}`;
}

async function formatRecent(user) {
  const expenses = await getRecentExpenses(user.id, 10);
  if (!expenses.length) return '📜 No expenses yet. Start by typing one!';
  const lines = expenses.map(e => {
    const d = dayjs(e.spent_at).tz(user.timezone || 'Asia/Kolkata').format('DD/MM HH:mm');
    return `${e.cat_l1 === 'essential' ? '🟢' : '🟡'} ${d}  *₹${parseFloat(e.amount).toLocaleString('en-IN')}*  ${e.description || e.merchant || e.cat_l2}${e.source === 'photo' ? ' 📷' : e.source === 'sms_auto' ? ' 🏦' : ''}`;
  });
  return `📜 *Recent Expenses*\n\n${lines.join('\n')}`;
}

async function formatTopMerchants(user) {
  const merchants = await getTopMerchants(user.id, 30, 10);
  if (!merchants.length) return '🏪 Not enough data yet.';
  const lines = merchants.map((m, i) => {
    const n = parseFloat(m.avg_necessity);
    const icon = n >= 0.7 ? '🟢' : n >= 0.4 ? '🟡' : '🔴';
    return `${i + 1}. ${icon} *${m.merchant}*: ₹${parseFloat(m.total).toLocaleString('en-IN')} (${m.times}x)`;
  });
  return `🏪 *Top Spending (30 days)*\n\n${lines.join('\n')}\n\n🟢 essential  🟡 flexible  🔴 avoidable`;
}

async function formatAvoidable(user) {
  const avoidable = await getAvoidableExpenses(user.id, 30);
  if (!avoidable.length) return '🎉 No major avoidable expenses! Great discipline.';
  const total = avoidable.reduce((s, a) => s + parseFloat(a.total), 0);
  const lines = avoidable.map(a => `🔴 ${a.cat_l2}: *₹${parseFloat(a.total).toLocaleString('en-IN')}* (${a.times}x)`);
  return `🗑️ *Avoidable (30 days)*\n\n${lines.join('\n')}\n\n💡 Savings potential: *₹${total.toLocaleString('en-IN')}/month*\n📅 = *₹${(total * 12).toLocaleString('en-IN')}/year*!`;
}

// ════════════════════════════════════════════
// Scheduled Jobs
// ════════════════════════════════════════════

// Weekly report — Sunday 9 PM IST for all active users
cron.schedule('0 21 * * 0', async () => {
  console.log('⏰ Sending weekly reports...');
  const users = await getActiveUsers();
  for (const user of users) {
    try {
      const report = await generateWeeklyReport(user);
      await client.sendMessage(user.phone, '📊 *Your Weekly Savings Report*\n\n' + report);
      console.log(`  ✅ Report sent to ${user.name || user.phone}`);
    } catch (e) {
      console.error(`  ❌ Failed for ${user.phone}:`, e.message);
    }
  }
}, { timezone: config.tz });

// Daily summary — 10 PM IST for all active users
cron.schedule('0 22 * * *', async () => {
  const users = await getActiveUsers();
  for (const user of users) {
    try {
      const summary = await formatToday(user);
      await client.sendMessage(user.phone, '🌙 *End of Day*\n\n' + summary);
    } catch (e) {
      console.error(`  ❌ Daily summary failed for ${user.phone}:`, e.message);
    }
  }
}, { timezone: config.tz });

// ════════════════════════════════════════════
// Start
// ════════════════════════════════════════════
console.log('🚀 Starting BachaoBot v2 (Multi-user)...');
console.log(`📍 ${config.tz} | API port: ${config.apiPort}`);
client.initialize();

process.on('SIGINT', async () => { console.log('\n🛑 Shutting down...'); await client.destroy(); process.exit(0); });
process.on('unhandledRejection', (err) => console.error('Unhandled:', err));
