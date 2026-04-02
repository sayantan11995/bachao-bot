# BachaoBot 🏦

**AI-powered WhatsApp expense tracker & savings coach for personal use.**

Track expenses by messaging yourself on WhatsApp. Get AI-powered savings suggestions, budget alerts, and weekly financial coaching — all through WhatsApp.

## How it works

```
You (WhatsApp) ──→ "200 chai"
                         │
BachaoBot ──→ Parses with Groq AI
                         │
                    ┌─────┴─────┐
                    │ PostgreSQL │
                    └─────┬─────┘
                         │
              ✅ ₹200 — food-snacks (avoidable)
              📊 Today: ₹650 / ₹800 budget
              ████████░░ 81%
```

Auto-captures bank SMS via Android automation (optional):
```
Bank SMS ──→ MacroDroid/Tasker ──→ HTTP POST ──→ BachaoBot API
                                                      │
                                              Auto-logged + notified
```

---

## Features

- **Natural language expense logging** — "spent 450 on zomato", "auto 80", "rent 15000"
- **AI categorization** — Automatically classifies expenses into essential/discretionary with necessity scores
- **Budget tracking** — Daily budget with visual progress bars and alerts
- **AI savings coach** — Weekly reports with specific, actionable savings suggestions
- **Bank SMS auto-capture** — Android automation forwards bank debit SMS for auto-logging
- **Merchant memory** — Learns your spending patterns for better categorization
- **Bilingual support** — Understands Hindi commands (aaj, hafta, mahina)
- **Scheduled reports** — Daily summary at 10 PM, weekly analysis on Sundays

---

## Setup

### Prerequisites

- **Azure VM** (or any Ubuntu server) with 2GB+ RAM
- **Groq API key** — free at [console.groq.com](https://console.groq.com)
- **WhatsApp** on your phone
- **Android phone** (optional, for SMS auto-forwarding)

### Quick Setup

```bash
# 1. Copy project to your VM
scp -r ./bachao-bot user@YOUR_VM_IP:~/

# 2. SSH into your VM
ssh user@YOUR_VM_IP

# 3. Run setup script
cd ~/bachao-bot
chmod +x deploy.sh
./deploy.sh

# 4. Configure environment
nano .env
# Fill in: GROQ_API_KEY, MY_PHONE_NUMBER, MONTHLY_INCOME

# 5. Start the bot
npm start

# 6. Scan the QR code with WhatsApp
#    (Settings → Linked Devices → Link a Device)
```

### Manual Setup (if deploy.sh doesn't work)

```bash
# Install PostgreSQL
sudo apt install postgresql postgresql-contrib
sudo systemctl start postgresql

# Create database
sudo -u postgres psql
CREATE USER bachao_user WITH PASSWORD 'your_password';
CREATE DATABASE bachao OWNER bachao_user;
\q

# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install nodejs

# Install Chromium (needed for WhatsApp Web)
sudo apt install chromium-browser

# Install dependencies
cd ~/bachao-bot
npm install

# Setup database schema
node src/db/client.js

# Start
npm start
```

---

## Commands

| Command | What it does |
|---------|-------------|
| `200 chai` | Log ₹200 expense for chai |
| `spent 500 on swiggy dinner` | Log with description |
| `rent 15000` | Log rent payment |
| `today` / `aaj` | Today's spending summary |
| `week` / `hafta` | This week's summary |
| `month` / `mahina` | Monthly overview with categories |
| `recent` | Last 10 expenses |
| `report` | AI weekly savings analysis |
| `top` | Top spending merchants (30 days) |
| `waste` | Avoidable expenses breakdown |
| `undo` | Delete last logged expense |
| `budget 800` | Set daily budget to ₹800 |
| `ask how much on food?` | Ask AI about your spending |
| `help` | Show all commands |

---

## Android SMS Auto-Forwarding

This lets the bot automatically capture bank transaction SMS without manual entry.

### Option 1: MacroDroid (Recommended, Free)

1. Install [MacroDroid](https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid) from Play Store

2. Create a new macro:
   - **Trigger:** SMS Received
   - **Constraint:** SMS sender contains any of: `HDFCBK`, `SBIINB`, `ICICIB`, `AXISBK`, `PAYTMB`, `KOTAKB` (add your bank's sender IDs)
   - **Action:** HTTP Request
     - Method: POST
     - URL: `http://YOUR_VM_IP:3100/api/sms`
     - Content Type: `application/json`
     - Body:
     ```json
     {
       "sender": "{triggersmssender}",
       "body": "{triggersmsbody}",
       "timestamp": "{year}-{month}-{dayofmonth}T{hour}:{minute}:{second}+05:30"
     }
     ```

3. Enable the macro and grant SMS permissions

### Option 2: Tasker (Paid, More Powerful)

1. Install [Tasker](https://play.google.com/store/apps/details?id=net.dinglisch.android.taskerm)

2. Create Profile → Event → Phone → Received Text
   - Sender: `HDFCBK|SBIINB|ICICIB|AXISBK` (regex)

3. Create Task → Net → HTTP Request
   - Method: POST
   - URL: `http://YOUR_VM_IP:3100/api/sms`
   - Headers: `Content-Type: application/json`
   - Body: `{"sender": "%SMSRF", "body": "%SMSRB"}`

### Testing SMS Endpoint

```bash
# Test from your local machine
curl -X POST http://YOUR_VM_IP:3100/api/sms \
  -H "Content-Type: application/json" \
  -d '{"sender": "HDFCBK", "body": "Rs 450.00 debited from HDFC Bank Card ending 1234 at SWIGGY on 15-01-25. Avl Bal: Rs 25000.00"}'
```

### Security Note

The SMS endpoint is unauthenticated for simplicity (personal use). For production:
- Use a simple API key in headers
- Restrict to your phone's IP
- Use HTTPS (set up with Let's Encrypt)

---

## Azure VM Configuration

### Recommended VM Size

- **B1ms** (1 vCPU, 2GB RAM) — sufficient for personal use
- Cost: ~₹1,200/month

### Network Security Group (NSG) Rules

Open these ports:
- **22** — SSH
- **3100** — SMS API (restrict to your phone's IP if possible)

```bash
# Azure CLI
az network nsg rule create \
  --resource-group YOUR_RG \
  --nsg-name YOUR_NSG \
  --name AllowSMSAPI \
  --priority 1100 \
  --direction Inbound \
  --access Allow \
  --protocol Tcp \
  --destination-port-range 3100
```

### Keep Bot Running with PM2

```bash
# Start with PM2
pm2 start ecosystem.config.cjs

# View logs
pm2 logs bachao-bot

# Auto-restart on VM reboot
pm2 startup
pm2 save

# Monitor
pm2 monit
```

---

## Project Structure

```
bachao-bot/
├── .env                    # Your configuration (git-ignored)
├── .env.example            # Template
├── package.json
├── deploy.sh               # VM setup script
├── ecosystem.config.cjs    # PM2 config
├── src/
│   ├── index.js            # WhatsApp bot + Express server
│   ├── config.js           # Configuration loader
│   ├── db/
│   │   ├── client.js       # PostgreSQL connection
│   │   └── setup.sql       # Schema + seed data
│   ├── services/
│   │   ├── parser.js       # Groq AI expense parser + SMS parser
│   │   ├── expenses.js     # Expense CRUD + budget tracking
│   │   └── coach.js        # AI savings coach + reports
│   └── routes/
│       └── sms.js          # SMS forwarding API endpoint
└── logs/                   # PM2 log files
```

---

## Troubleshooting

**QR code not showing?**
- Ensure Chromium is installed: `which chromium-browser`
- Set in .env: `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser`

**WhatsApp disconnects?**
- Check your phone has internet
- Re-link: delete `.wwebjs_auth/` folder and restart

**SMS not being captured?**
- Test endpoint: `curl http://localhost:3100/api/health`
- Check MacroDroid logs
- Ensure Azure NSG port 3100 is open

**Database errors?**
- Check PostgreSQL: `sudo systemctl status postgresql`
- Re-run schema: `node src/db/client.js`

---

## Roadmap

- [x] WhatsApp bot with natural language parsing
- [x] AI categorization (essential vs discretionary)
- [x] Daily budget tracking with visual progress
- [x] AI savings coaching with weekly reports
- [x] Bank SMS auto-capture via Android automation
- [ ] Receipt photo OCR
- [ ] Voice message support
- [ ] Monthly trend charts (image generation)
- [ ] Export to CSV/PDF
- [ ] Multi-user support
