#!/bin/bash
# ════════════════════════════════════════════
# BachaoBot — Azure VM Setup Script
# Run this on your Azure VM (Ubuntu 22.04/24.04)
# ════════════════════════════════════════════

set -e

echo "🚀 Setting up BachaoBot on Azure VM..."
echo ""

# ── 1. System Dependencies ──
echo "📦 Installing system dependencies..."
sudo apt-get update
sudo apt-get install -y \
  curl \
  git \
  build-essential \
  postgresql \
  postgresql-contrib \
  chromium-browser \
  tesseract-ocr \
  tesseract-ocr-hin \
  libtesseract-dev \
  fonts-liberation \
  libatk-bridge2.0-0 \
  libatk1.0-0 \
  libcups2 \
  libdrm2 \
  libgbm1 \
  libnss3 \
  libxcomposite1 \
  libxdamage1 \
  libxrandr2 \
  xdg-utils

# ── 2. Node.js 20 LTS ──
echo "📦 Installing Node.js 20..."
if ! command -v node &>/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "   Node: $(node -v)"
echo "   npm: $(npm -v)"

# ── 3. PostgreSQL Setup ──
echo "🗄️  Setting up PostgreSQL..."
sudo systemctl start postgresql
sudo systemctl enable postgresql

# Create database and user
# NOTE: Change the password below!
DB_PASSWORD="${DB_PASSWORD:-change_me_to_something_secure}"

sudo -u postgres psql -c "CREATE USER bachao_user WITH PASSWORD '${DB_PASSWORD}';" 2>/dev/null || echo "   User already exists"
sudo -u postgres psql -c "CREATE DATABASE bachao OWNER bachao_user;" 2>/dev/null || echo "   Database already exists"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE bachao TO bachao_user;"

echo "   ✅ PostgreSQL ready (db: bachao, user: bachao_user)"

# ── 4. Project Setup ──
echo "📁 Setting up project..."
cd ~
if [ ! -d "bachao-bot" ]; then
  echo "   ⚠️  Copy the bachao-bot folder to ~/bachao-bot first!"
  echo "   Use: scp -r ./bachao-bot user@YOUR_VM_IP:~/"
  exit 1
fi

cd bachao-bot

# Install dependencies
echo "📦 Installing Node.js dependencies..."
npm install

# ── 5. Environment Configuration ──
if [ ! -f .env ]; then
  cp .env.example .env
  # Set the DB password
  sed -i "s/your_secure_password_here/${DB_PASSWORD}/" .env
  echo ""
  echo "⚠️  IMPORTANT: Edit .env with your actual values:"
  echo "   nano ~/bachao-bot/.env"
  echo ""
  echo "   Required:"
  echo "   - GROQ_API_KEY (from console.groq.com)"
  echo "   - MY_PHONE_NUMBER (with country code, no +)"
  echo "   - MONTHLY_INCOME"
  echo ""
fi

# ── 6. Initialize Database ──
echo "🗄️  Initializing database schema..."
# Need to set PGPASSWORD for the psql command
PGPASSWORD="${DB_PASSWORD}" psql -U bachao_user -d bachao -f src/db/setup.sql 2>/dev/null || {
  echo "   Running via Node..."
  node src/db/client.js
}

echo "   ✅ Schema and seed data ready"

# ── 7. Firewall (open SMS API port) ──
echo "🔒 Configuring firewall..."
sudo ufw allow 3100/tcp comment "BachaoBot SMS API" 2>/dev/null || true
# Also allow on Azure NSG — remind user
echo "   ℹ️  Remember to also open port 3100 in Azure NSG (Network Security Group)"

# ── 8. PM2 for Process Management ──
echo "📦 Installing PM2..."
sudo npm install -g pm2

# Create PM2 ecosystem file
cat > ecosystem.config.cjs << 'EOF'
module.exports = {
  apps: [{
    name: 'bachao-bot',
    script: 'src/index.js',
    node_args: '--experimental-vm-modules',
    env: {
      NODE_ENV: 'production',
    },
    max_memory_restart: '500M',
    restart_delay: 5000,
    max_restarts: 10,
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    error_file: './logs/error.log',
    out_file: './logs/output.log',
    merge_logs: true,
  }],
};
EOF

mkdir -p logs

# ── 9. Chromium for whatsapp-web.js ──
echo "🌐 Setting Chromium path for Puppeteer..."
export PUPPETEER_EXECUTABLE_PATH=$(which chromium-browser)
echo "PUPPETEER_EXECUTABLE_PATH=$(which chromium-browser)" >> .env

echo ""
echo "════════════════════════════════════════════"
echo "✅ Setup complete!"
echo "════════════════════════════════════════════"
echo ""
echo "NEXT STEPS:"
echo ""
echo "1. Edit your .env file:"
echo "   nano ~/bachao-bot/.env"
echo ""
echo "2. Start the bot (first time — need to scan QR):"
echo "   cd ~/bachao-bot && npm start"
echo ""
echo "3. Scan the QR code with WhatsApp"
echo "   (Open WhatsApp → Settings → Linked Devices → Link a Device)"
echo ""
echo "4. Send yourself a message like '200 chai' to test"
echo ""
echo "5. For production, use PM2:"
echo "   pm2 start ecosystem.config.cjs"
echo "   pm2 save"
echo "   pm2 startup  (follow the instructions to enable boot startup)"
echo ""
echo "6. For SMS auto-forwarding from your phone:"
echo "   Install MacroDroid/Tasker on Android"
echo "   Set trigger: SMS received from bank shortcodes"
echo "   Set action: HTTP POST to http://YOUR_VM_IP:3100/api/sms"
echo "   Body: {\"sender\": \"{sender}\", \"body\": \"{body}\"}"
echo ""
echo "════════════════════════════════════════════"
