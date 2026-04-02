import Groq from 'groq-sdk';
import { config } from '../config.js';
import db from '../db/client.js';
import { getMonthSpend, getAvoidableExpenses, getTopMerchants, getDailyTrend } from './expenses.js';

const groq = new Groq({ apiKey: config.groq.apiKey });

// ── Weekly report for a specific user ──
export async function generateWeeklyReport(user) {
  const userId = user.id;
  const income = parseFloat(user.monthly_income || 50000);
  const monthData = await getMonthSpend(userId);
  const avoidable = await getAvoidableExpenses(userId, 7);
  const topMerchants = await getTopMerchants(userId, 7, 8);
  const trend = await getDailyTrend(userId);
  const savingsPotential = avoidable.reduce((s, c) => s + parseFloat(c.total), 0);

  const prompt = `You are "Bachao" — a friendly, no-nonsense Indian personal finance coach. Mix English with occasional Hindi phrases.

USER: ${user.name || 'Friend'} from ${user.city || 'India'}
Monthly income: ₹${income.toLocaleString('en-IN')}
Days into month: ${monthData.daysElapsed} / ${monthData.daysInMonth}

THIS MONTH:
Total: ₹${parseFloat(monthData.total).toLocaleString('en-IN')} | Essential: ₹${parseFloat(monthData.essential).toLocaleString('en-IN')} | Discretionary: ₹${parseFloat(monthData.discretionary).toLocaleString('en-IN')} | Txns: ${monthData.count}

CATEGORIES:
${monthData.categories.slice(0, 8).map(c => `  ${c.cat_l2}: ₹${parseFloat(c.total).toLocaleString('en-IN')} (${c.count}x, necessity:${(c.avg_necessity * 100).toFixed(0)}%)`).join('\n')}

AVOIDABLE (7 days, necessity<40%):
${avoidable.length > 0 ? avoidable.map(a => `  ${a.cat_l2}: ₹${parseFloat(a.total).toLocaleString('en-IN')} (${a.times}x)`).join('\n') : '  None — great discipline!'}

TOP MERCHANTS (7 days):
${topMerchants.map(m => `  ${m.merchant}: ₹${parseFloat(m.total).toLocaleString('en-IN')} (${m.times}x)`).join('\n')}

GENERATE:
1. 📊 One-line verdict
2. 💰 Top 3 savings opportunities with EXACT ₹ amounts — specific actions
3. 🎯 Monthly + yearly projected savings
4. ⚡ One quick win for tomorrow
5. 👏 One positive observation

Under 300 words. Emojis + bullets. Conversational. Frame savings as gains, not losses. If sparse data (<5 txns), encourage consistent tracking.`;

  try {
    const response = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7, max_tokens: 600,
    });
    const report = response.choices[0]?.message?.content?.trim();
    await db.query(
      `INSERT INTO insights (user_id, insight_type, title, body, savings_amount) VALUES ($1,'weekly_report',$2,$3,$4)`,
      [userId, `Week ${Math.ceil(monthData.daysElapsed / 7)} Report`, report, savingsPotential]
    );
    return report;
  } catch (err) {
    console.error('Coach error:', err.message);
    return '⚠️ Could not generate report. Try again later.';
  }
}

// ── Budget alert ──
export async function generateBudgetAlert(todaySpend, dailyBudget, latestExpense) {
  const overBy = todaySpend - dailyBudget;
  if (overBy <= 0) return null;

  const prompt = `You are Bachao, friendly Indian finance coach. User exceeded daily budget.
Budget: ₹${dailyBudget} | Today: ₹${todaySpend} | Over: ₹${overBy}
Latest: ₹${latestExpense.amount} on ${latestExpense.description} (${latestExpense.cat_l2}, necessity:${(latestExpense.necessity_score * 100).toFixed(0)}%)

SHORT 2-3 sentence WhatsApp alert. Friendly, not preachy. If essential(>0.7), be understanding. If avoidable(<0.3), gently suggest skipping tomorrow. 1-2 emojis max.`;

  try {
    const r = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7, max_tokens: 150,
    });
    return r.choices[0]?.message?.content?.trim();
  } catch {
    return `⚠️ Today: ₹${todaySpend} — over budget by ₹${overBy}.`;
  }
}

// ── Expense acknowledgment with budget bar ──
export function generateAck(expense, todaySpend, dailyBudget) {
  const remaining = dailyBudget - todaySpend;
  const pct = Math.round((todaySpend / dailyBudget) * 100);
  const filled = Math.min(10, Math.round((todaySpend / dailyBudget) * 10));
  const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
  const label = expense.necessity_score >= 0.8 ? 'essential' : expense.necessity_score >= 0.5 ? 'important' : expense.necessity_score >= 0.3 ? 'nice-to-have' : 'avoidable';

  let ack = `✅ *₹${expense.amount}* — ${expense.description}\n`;
  ack += `📂 ${expense.cat_l2} (${label})\n`;
  ack += `📊 Today: ₹${todaySpend} / ₹${dailyBudget}`;
  ack += remaining >= 0 ? ` (₹${remaining} left)` : ` ⚠️ *Over by ₹${Math.abs(remaining)}*`;
  ack += `\n${bar} ${pct}%`;
  return ack;
}

// ── Answer freeform questions ──
export async function answerSpendingQuestion(user, question) {
  const monthData = await getMonthSpend(user.id);
  const topMerchants = await getTopMerchants(user.id, 30, 10);
  const avoidable = await getAvoidableExpenses(user.id, 30);
  const income = parseFloat(user.monthly_income || 50000);

  const prompt = `You are Bachao, Indian finance assistant. Answer based on ${user.name || 'this user'}'s data.

Question: "${question}"

Total: ₹${parseFloat(monthData.total).toLocaleString('en-IN')} | Income: ₹${income.toLocaleString('en-IN')} | Savings rate: ${(((income - parseFloat(monthData.total)) / income) * 100).toFixed(1)}%
Categories: ${monthData.categories.map(c => `${c.cat_l2}: ₹${parseFloat(c.total).toLocaleString('en-IN')}(${c.count}x)`).join(', ')}
Top merchants: ${topMerchants.map(m => `${m.merchant}: ₹${parseFloat(m.total).toLocaleString('en-IN')}(${m.times}x)`).join(', ')}
Avoidable: ${avoidable.map(a => `${a.cat_l2}: ₹${parseFloat(a.total).toLocaleString('en-IN')}`).join(', ')}

Concise (<200 words), use ₹, be specific. If insufficient data, say so honestly.`;

  try {
    const r = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.5, max_tokens: 400,
    });
    return r.choices[0]?.message?.content?.trim();
  } catch {
    return '⚠️ Could not process your question. Try again.';
  }
}
