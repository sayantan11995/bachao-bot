import dotenv from 'dotenv';
dotenv.config();

export const config = {
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432'),
    name: process.env.DB_NAME || 'bachao',
    user: process.env.DB_USER || 'bachao_user',
    password: process.env.DB_PASSWORD,
  },
  groq: {
    apiKey: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  },
  myPhone: process.env.MY_PHONE_NUMBER,
  monthlyIncome: parseFloat(process.env.MONTHLY_INCOME || '50000'),
  dailyBudget: process.env.DAILY_BUDGET
    ? parseFloat(process.env.DAILY_BUDGET)
    : null,  // auto-calculated if not set
  apiPort: parseInt(process.env.API_PORT || '3100'),
  tz: process.env.TZ || 'Asia/Kolkata',
};
