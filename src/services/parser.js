import Groq from 'groq-sdk';
import { config } from '../config.js';
import db from '../db/client.js';

const groq = new Groq({ apiKey: config.groq.apiKey });

// ── Parse natural language expense ──
export async function parseExpenseMessage(message) {
  const memoryMatch = await matchMerchantMemory(message);

  const prompt = `You are an Indian expense parser. Parse this message into a structured expense.

Message: "${message}"
${memoryMatch ? `Known merchant match: ${JSON.stringify(memoryMatch)}` : ''}

Rules:
- Amount must be a number (strip ₹, Rs, INR, commas). If no amount, set 0.
- Merchant: store/brand name (lowercase)
- cat_l1: essential | discretionary | investment | debt
- cat_l2: food-delivery, food-snacks, food-home, transport-ride, transport-fuel, transport-public, groceries, medical-pharmacy, subscriptions-ott, subscriptions-other, shopping-online, shopping-clothes, housing-rent, utilities-power, utilities-water, utilities-internet, telecom, health-fitness, education, habits-tobacco, habits-alcohol, entertainment, personal-care, gifts, misc
- necessity_score: 0.0 (luxury) to 1.0 (necessity)
- Indian context: chai=0.15, cigarettes=0.05, rent=1.0, medicines=0.95, Swiggy=0.25

Respond ONLY with valid JSON:
{"amount":number,"description":"string","merchant":"string or null","cat_l1":"string","cat_l2":"string","necessity_score":number}`;

  try {
    const response = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      max_tokens: 200,
    });
    const parsed = JSON.parse(cleanJson(response.choices[0]?.message?.content));

    if (memoryMatch) {
      parsed.cat_l1 = memoryMatch.default_cat_l1 || parsed.cat_l1;
      parsed.cat_l2 = memoryMatch.default_cat_l2 || parsed.cat_l2;
      parsed.necessity_score = memoryMatch.default_score ?? parsed.necessity_score;
    }
    return {
      amount: Math.abs(parseFloat(parsed.amount) || 0),
      description: parsed.description || message,
      merchant: parsed.merchant || null,
      cat_l1: parsed.cat_l1 || 'discretionary',
      cat_l2: parsed.cat_l2 || 'misc',
      necessity_score: Math.max(0, Math.min(1, parseFloat(parsed.necessity_score) || 0.5)),
    };
  } catch (err) {
    console.error('Parse error:', err.message);
    return fallbackParse(message);
  }
}

// ── Parse bank SMS ──
export async function parseBankSMS(smsBody, sender) {
  if (/(?:credited|received|refund|cashback)/i.test(smsBody)) return null;

  const debitPatterns = [
    /(?:Rs\.?|INR|₹)\s*([\d,]+\.?\d*)\s.*?(?:debited|spent|paid|withdrawn|transferred).*?(?:at|to|for)\s+([A-Za-z0-9\s._-]+?)(?:\s+on|\s+Avl|\s+Ref|\.|$)/i,
    /(?:debited|spent)\s.*?(?:Rs\.?|INR|₹)\s*([\d,]+\.?\d*)\s.*?(?:at|to|for)\s+([A-Za-z0-9\s._-]+?)(?:\s+on|\s+Avl|\.|$)/i,
    /(?:Rs\.?|INR|₹)\s*([\d,]+\.?\d*)\s.*?(?:sent|paid|transferred)\s+to\s+([A-Za-z0-9\s._-]+?)(?:\s+via|\s+UPI|\s+Ref|\.|$)/i,
  ];

  for (const pattern of debitPatterns) {
    const match = smsBody.match(pattern);
    if (match) {
      const amount = parseFloat(match[1].replace(/,/g, ''));
      const merchant = match[2]?.trim().toLowerCase().replace(/\s+/g, ' ') || null;
      if (amount > 0) {
        const expense = await parseExpenseMessage(`${amount} at ${merchant || 'unknown'}`);
        expense.amount = amount;
        expense.merchant = merchant;
        expense.description = `Bank debit: ₹${amount} to ${merchant || 'unknown'}`;
        return expense;
      }
    }
  }

  // Fallback to LLM
  try {
    const response = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: `Parse this Indian bank SMS. Extract amount and merchant. Skip if credit/refund.\nSMS: "${smsBody}"\nRespond ONLY JSON: {"amount":number,"merchant":"string","is_debit":bool}` }],
      temperature: 0.1, max_tokens: 100,
    });
    const p = JSON.parse(cleanJson(response.choices[0]?.message?.content));
    if (!p.is_debit || p.amount <= 0) return null;
    const expense = await parseExpenseMessage(`${p.amount} at ${p.merchant || 'unknown'}`);
    expense.amount = p.amount;
    expense.merchant = p.merchant;
    return expense;
  } catch { return null; }
}

// ── Learn merchant ──
export async function learnMerchant(expense) {
  if (!expense.merchant || expense.merchant.length < 2) return;
  try {
    await db.query(
      `INSERT INTO merchant_memory (keyword, default_cat_l1, default_cat_l2, default_score)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (keyword) DO UPDATE SET default_cat_l1=$2, default_cat_l2=$3, default_score=$4, times_seen=merchant_memory.times_seen+1, updated_at=NOW()`,
      [expense.merchant.toLowerCase().trim(), expense.cat_l1, expense.cat_l2, expense.necessity_score]
    );
  } catch (_) {}
}

async function matchMerchantMemory(message) {
  try {
    const r = await db.query(
      `SELECT * FROM merchant_memory WHERE $1 ILIKE '%' || keyword || '%' ORDER BY LENGTH(keyword) DESC LIMIT 1`,
      [message.toLowerCase()]
    );
    return r.rows[0] || null;
  } catch { return null; }
}

function cleanJson(text) {
  if (!text) return '{}';
  return text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
}

function fallbackParse(message) {
  const m = message.match(/(?:₹|Rs\.?|INR)?\s*(\d[\d,]*\.?\d*)/);
  return { amount: m ? parseFloat(m[1].replace(/,/g, '')) : 0, description: message, merchant: null, cat_l1: 'discretionary', cat_l2: 'misc', necessity_score: 0.5 };
}
