# Taimur Soft Tech — Render Telegram Bot

## Render-এ ডিপ্লয় করার নিয়ম (৩ মিনিট)

1. **GitHub-এ আপলোড**: GitHub-এ একটি নতুন **Private Repository** খুলে এই ফোল্ডারের ৩টি ফাইল (`index.js`, `package.json`, `README.md`) আপলোড করুন।
2. **Render-এ Web Service তৈরি**:
   - https://render.com এ লগইন করে **New + > Web Service** সিলেক্ট করুন।
   - আপনার GitHub রিপোজিটরি কানেক্ট করুন।
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node index.js`
   - **Instance Type**: `Free`
3. **Environment Variables যোগ করুন** (Render ড্যাশবোর্ডের **Environment** ট্যাবে):
   - `BOT_TOKEN` = আপনার Telegram Bot Token
   - `GEMINI_KEYS` = আপনার Gemini API Key (একাধিক হলে কমা `,` দিয়ে দিন)
   - `CLIENT_SHEET_URL` = আপনার Google Sheet লিংক (ঐচ্ছিক)
   - `SECRET_CODE` = `tst2026`
4. **২৪/৭ জাগা রাখতে (UptimeRobot)**:
   - ডিপ্লয় হলে Render থেকে পাওয়া লিংক (যেমন `https://your-bot.onrender.com`) কপি করে [UptimeRobot](https://uptimerobot.com)-এ ৫ মিনিটের একটি ফ্রি **HTTP(s) Monitor** চালু করে দিন। এতে বট কখনো ঘুমাবে না এবং ১ সেকেন্ডেই রিপ্লাই দেবে!
