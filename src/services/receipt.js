import { createWorker } from 'tesseract.js';
import sharp from 'sharp';
import Groq from 'groq-sdk';
import { config } from '../config.js';
import { writeFileSync, unlinkSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';

const groq = new Groq({ apiKey: config.groq.apiKey });

// Ensure temp directory exists
const TEMP_DIR = '/tmp/bachao-receipts';
if (!existsSync(TEMP_DIR)) mkdirSync(TEMP_DIR, { recursive: true });

// ── Process a receipt image → structured expense(s) ──
export async function processReceipt(imageBuffer, mimeType) {
  const startTime = Date.now();

  try {
    // 1. Pre-process image for better OCR
    const processed = await preprocessImage(imageBuffer);

    // 2. Run OCR
    const ocrText = await runOCR(processed);

    if (!ocrText || ocrText.trim().length < 10) {
      return { success: false, error: 'Could not read text from image. Try a clearer photo.' };
    }

    // 3. Parse receipt text with Groq
    const expenses = await parseReceiptText(ocrText);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`📷 Receipt processed in ${elapsed}s → ${expenses.length} item(s)`);

    return {
      success: true,
      ocrText,
      expenses,
      processingTime: elapsed,
    };
  } catch (err) {
    console.error('Receipt processing error:', err.message);
    return { success: false, error: 'Failed to process receipt. Try again.' };
  }
}

// ── Pre-process image for better OCR accuracy ──
async function preprocessImage(imageBuffer) {
  try {
    return await sharp(imageBuffer)
      .grayscale()                    // Convert to grayscale
      .normalize()                    // Enhance contrast
      .sharpen({ sigma: 1.5 })       // Sharpen text edges
      .resize(1600, null, {           // Scale up small images
        withoutEnlargement: false,
        fit: 'inside',
      })
      .toBuffer();
  } catch (err) {
    console.warn('Image preprocessing failed, using original:', err.message);
    return imageBuffer;
  }
}

// ── Run Tesseract OCR ──
async function runOCR(imageBuffer) {
  const tempPath = join(TEMP_DIR, `receipt_${Date.now()}.png`);

  try {
    writeFileSync(tempPath, imageBuffer);

    const worker = await createWorker('eng+hin', 1, {
      // logger: (m) => console.log(`  OCR: ${m.status} ${(m.progress * 100).toFixed(0)}%`),
    });

    const { data: { text } } = await worker.recognize(tempPath);
    await worker.terminate();

    return text;
  } finally {
    try { unlinkSync(tempPath); } catch (_) {}
  }
}

// ── Parse OCR text into structured expenses using Groq ──
async function parseReceiptText(ocrText) {
  const prompt = `You are an Indian receipt/bill parser. Extract ALL expense items from this receipt text.

RECEIPT TEXT (from OCR, may have errors):
"""
${ocrText.substring(0, 2000)}
"""

RULES:
- Extract the TOTAL amount if visible (look for "Total", "Grand Total", "Net Amount", "Amount Due")
- If individual line items are visible, extract those too
- For restaurant bills: look for food items, taxes (GST/CGST/SGST), service charges
- For shop receipts: look for individual products with prices
- For fuel receipts: look for liters, rate, total
- Clean up OCR errors in merchant/item names
- Amounts in INR (₹/Rs/INR)
- Guess the merchant name from the header or any brand name visible
- If you see BOTH individual items AND a total, return ONLY the total as a single expense (don't double count)

Respond ONLY with valid JSON array (no markdown, no explanation):
[{"amount": number, "description": "what was purchased", "merchant": "store/restaurant name or null", "is_total": true/false}]

If you can't parse anything useful, return: [{"amount": 0, "description": "unparseable receipt", "merchant": null, "is_total": false}]`;

  try {
    const response = await groq.chat.completions.create({
      model: config.groq.model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.1,
      max_tokens: 500,
    });

    const text = response.choices[0]?.message?.content?.trim();
    const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const items = JSON.parse(cleaned);

    // If we have both line items and a total, prefer the total
    const hasTotal = items.find((i) => i.is_total && i.amount > 0);
    if (hasTotal && items.length > 1) {
      return [hasTotal];
    }

    return items.filter((i) => i.amount > 0);
  } catch (err) {
    console.error('Receipt parse error:', err.message);
    // Try to extract at least a total amount with regex
    const totalMatch = ocrText.match(/(?:total|amount|grand\s*total|net)\s*:?\s*(?:₹|rs\.?|inr)?\s*([\d,]+\.?\d*)/i);
    if (totalMatch) {
      return [{ amount: parseFloat(totalMatch[1].replace(/,/g, '')), description: 'Receipt total', merchant: null }];
    }
    return [];
  }
}

// ── Format receipt result for WhatsApp message ──
export function formatReceiptResult(result) {
  if (!result.success) {
    return `📷 ❌ ${result.error}`;
  }

  if (result.expenses.length === 0) {
    return `📷 Could not find any amounts in the receipt.\n\nOCR text:\n_${result.ocrText.substring(0, 200)}..._\n\nYou can manually log it: \`amount description\``;
  }

  let msg = `📷 *Receipt scanned* (${result.processingTime}s)\n\n`;

  if (result.expenses.length === 1) {
    const e = result.expenses[0];
    msg += `💰 *₹${e.amount.toLocaleString('en-IN')}*`;
    if (e.merchant) msg += ` at ${e.merchant}`;
    if (e.description) msg += `\n📝 ${e.description}`;
  } else {
    result.expenses.forEach((e, i) => {
      msg += `${i + 1}. ₹${e.amount.toLocaleString('en-IN')} — ${e.description}`;
      if (e.merchant) msg += ` (${e.merchant})`;
      msg += '\n';
    });
  }

  msg += `\n✅ Saved! Reply \`undo\` to remove.`;
  return msg;
}
