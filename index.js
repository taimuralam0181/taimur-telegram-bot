// ============================================================================
// Taimur Soft Tech — 24/7 Instant-Reply Telegram Bot (Render Edition)
// Features:
//  - Auto Webhook on Render (0-1s reply) + Local Polling fallback
//  - Inline Clickable Button Menu + 1-Click VAT & Delete Buttons
//  - Bangla/Banglish Voice-to-Action (2nd Brain, Reminders, News)
//  - Photo-to-SyncFood CSV (Menu/Inventory/Recipes) + Receipt/Card Scanner
//  - Live Client Sheet Search & AI + 8:00 AM Chattogram News & Weather
// ============================================================================

process.on("unhandledRejection", (err) => console.error("Unhandled Rejection:", err?.message || err));
process.on("uncaughtException", (err) => console.error("Uncaught Exception:", err?.message || err));

const express = require("express");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN || "PASTE_YOUR_TELEGRAM_BOT_TOKEN";
const GEMINI_KEYS = (process.env.GEMINI_KEYS || process.env.GEMINI_API_KEY || "")
  .split(",")
  .map((k) => k.trim())
  .filter(Boolean);
const CLIENT_SHEET_URL = process.env.CLIENT_SHEET_URL || "";
const SECRET_CODE = process.env.SECRET_CODE || "tst2026";
const MORNING_NEWS_HOUR = Number(process.env.MORNING_NEWS_HOUR || 8);
const RENDER_URL = (process.env.RENDER_EXTERNAL_URL || process.env.WEBHOOK_URL || "").replace(/\/+$/, "");
const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || "").trim();
let GIST_ID = (process.env.GIST_ID || "").trim();
const GIST_FILENAME = "taimur_2nd_brain_backup.json";

const DATA_FILE = path.join(__dirname, "bot_data.json");

const SCHEMAS = {
  menu: ["code", "category", "item", "price", "tax_percent", "tax_inclusive", "sc_exempt", "discount_exempt", "active", "image", "portions", "price_lists", "tags", "type", "recipe", "combo", "sort_order"],
  inventory: ["item", "unit", "qty_on_hand", "unit_cost", "reorder_level", "category", "purchase_unit", "purchase_factor", "sku", "min_level"],
  recipes: ["menu_item", "ingredient", "qty", "unit", "portion"]
};

// -------------------- STORAGE --------------------
function loadDB() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    }
  } catch (_) {}
  return { authorized: {}, states: {}, notes: {}, reminders: {}, newsSubs: {}, lastNewsDate: "" };
}

let syncTimer = null;
async function pushCloudBackup(db) {
  if (!GITHUB_TOKEN) return;
  try {
    const headers = {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "Taimur-Telegram-Bot"
    };
    const body = JSON.stringify({
      description: "Taimur Soft Tech 2nd Brain Cloud Backup",
      public: false,
      files: { [GIST_FILENAME]: { content: JSON.stringify(db, null, 2) } }
    });
    if (GIST_ID) {
      const res = await fetch(`https://api.github.com/gists/${GIST_ID}`, { method: "PATCH", headers, body });
      if (!res.ok) console.error("Cloud Sync PATCH Error:", res.status, await res.text());
      else console.log("Cloud Backup Synced (PATCH):", GIST_ID);
    } else {
      const res = await fetch("https://api.github.com/gists", { method: "POST", headers, body });
      const data = await res.json();
      if (!res.ok) console.error("Cloud Sync POST Error:", res.status, data);
      else if (data?.id) {
        GIST_ID = data.id;
        console.log("Cloud Backup Created (POST):", GIST_ID);
      }
    }
  } catch (e) {
    console.error("Cloud Sync Error:", e.message);
  }
}

async function loadCloudBackup() {
  if (!GITHUB_TOKEN) return;
  try {
    const headers = {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Taimur-Telegram-Bot"
    };
    if (!GIST_ID) {
      const listRes = await fetch("https://api.github.com/gists?per_page=30", { headers });
      const gists = await listRes.json();
      if (Array.isArray(gists)) {
        const found = gists.find((g) => g.files && g.files[GIST_FILENAME]);
        if (found) GIST_ID = found.id;
      }
    }
    if (GIST_ID) {
      const res = await fetch(`https://api.github.com/gists/${GIST_ID}`, { headers });
      const data = await res.json();
      const content = data?.files?.[GIST_FILENAME]?.content;
      if (content) {
        const parsed = JSON.parse(content);
        DB = { authorized: {}, states: {}, notes: {}, reminders: {}, newsSubs: {}, lastNewsDate: "", ...parsed };
        fs.writeFileSync(DATA_FILE, JSON.stringify(DB, null, 2), "utf8");
        console.log("Loaded 2nd Brain from Cloud Gist:", GIST_ID);
      }
    }
  } catch (e) {
    console.error("Cloud Load Error:", e.message);
  }
}

function saveDB(db) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), "utf8");
  } catch (e) {
    console.error("Save DB Error:", e.message);
  }
  if (GITHUB_TOKEN) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => pushCloudBackup(db), 1000);
  }
}

let DB = loadDB();

function getDhakaNow() {
  return new Date(Date.now() + 6 * 3600 * 1000);
}

function getDhakaNowStr() {
  return getDhakaNow().toISOString().replace("T", " ").slice(0, 16);
}

function getUserState(chatId) {
  const key = String(chatId);
  if (!DB.states[key]) DB.states[key] = { mode: "brain", vat: "0", sfType: "menu" };
  return DB.states[key];
}

function setUserState(chatId, st) {
  DB.states[String(chatId)] = st;
  saveDB(DB);
}

// -------------------- TELEGRAM API --------------------
async function tgCall(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

async function sendMsg(chatId, text, replyMarkup = null) {
  const body = { chat_id: chatId, text: String(text).slice(0, 4000), parse_mode: "Markdown" };
  if (replyMarkup) body.reply_markup = replyMarkup;
  let data = await tgCall("sendMessage", body);
  if (!data.ok && body.parse_mode) {
    delete body.parse_mode;
    data = await tgCall("sendMessage", body);
  }
  return data;
}

async function sendCsvDocument(chatId, filename, csvText, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (caption) form.append("caption", caption);
  const blob = new Blob(["\uFEFF" + csvText], { type: "text/csv;charset=utf-8;" });
  form.append("document", blob, filename);

  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, {
    method: "POST",
    body: form
  });
  return res.json();
}

async function downloadTgFile(fileId) {
  const info = await tgCall("getFile", { file_id: fileId });
  if (!info.ok || !info.result?.file_path) return null;
  const fileRes = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${info.result.file_path}`);
  const buf = Buffer.from(await fileRes.arrayBuffer());
  return { base64: buf.toString("base64"), filePath: info.result.file_path };
}

// -------------------- GEMINI AI --------------------
async function callGemini(parts) {
  if (!GEMINI_KEYS.length) throw new Error("GEMINI_KEYS সেট করা হয়নি।");
  let lastErr = "No Gemini key";
  for (const key of GEMINI_KEYS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts }] })
        }
      );
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text.trim();
      lastErr = data?.error?.message || "Empty response";
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

// -------------------- KEYBOARDS --------------------
function getMainMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🍽️ SyncFood CSV", callback_data: "mode_syncfood" },
        { text: "📊 Client Sheet", callback_data: "mode_client" }
      ],
      [
        { text: "🧠 2nd Brain", callback_data: "mode_brain" },
        { text: "📰 Daily News", callback_data: "action_news" }
      ],
      [
        { text: "📝 আমার নোটস", callback_data: "action_notes" },
        { text: "⏰ রিমাইন্ডার", callback_data: "action_reminders" }
      ]
    ]
  };
}

function getSyncFoodKeyboard(st) {
  const v = String(st?.vat || "0");
  const t = String(st?.sfType || "menu");
  return {
    inline_keyboard: [
      [
        { text: (t === "menu" ? "✅ " : "") + "📋 Menu", callback_data: "sf_type_menu" },
        { text: (t === "inventory" ? "✅ " : "") + "📦 Inventory", callback_data: "sf_type_inventory" },
        { text: (t === "recipes" ? "✅ " : "") + "🧪 Recipes", callback_data: "sf_type_recipes" }
      ],
      [
        { text: (v === "0" ? "✅ " : "") + "0% VAT", callback_data: "vat_0" },
        { text: (v === "5" ? "✅ " : "") + "5% VAT", callback_data: "vat_5" },
        { text: (v === "7.5" ? "✅ " : "") + "7.5% VAT", callback_data: "vat_7.5" },
        { text: (v === "15" ? "✅ " : "") + "15% VAT", callback_data: "vat_15" }
      ],
      [{ text: "⬅️ মেইন মেনু", callback_data: "show_menu" }]
    ]
  };
}

// -------------------- CLIENT SHEET --------------------
async function fetchClientRows() {
  if (!CLIENT_SHEET_URL) return [];
  const m = CLIENT_SHEET_URL.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return [];
  const csvUrl = `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv`;
  const res = await fetch(csvUrl);
  if (!res.ok) return [];
  const text = await res.text();
  return text.split(/\r?\n/).filter(Boolean).map((line) => line.split(","));
}

async function searchClientSheet(query) {
  const rows = await fetchClientRows();
  if (!rows.length) return "❌ Client Sheet পাওয়া যায়নি বা `CLIENT_SHEET_URL` সেট করা নেই।";
  const q = query.toLowerCase();
  const headers = rows[0];
  const matches = rows.slice(1).filter((r) => r.join(" ").toLowerCase().includes(q)).slice(0, 10);
  if (!matches.length) return `🔍 "${query}" দিয়ে কোনো ক্লায়েন্ট পাওয়া যায়নি।`;
  return matches
    .map((r, i) => `*${i + 1}.* ` + headers.map((h, idx) => `${h}: ${r[idx] || "-"}`).join(" | "))
    .join("\n\n");
}

// -------------------- NEWS & WEATHER --------------------
async function getDailyBriefing() {
  let weatherText = "চট্টগ্রামের আবহাওয়া পাওয়া যায়নি।";
  try {
    const wRes = await fetch("https://api.open-meteo.com/v1/forecast?latitude=22.3569&longitude=91.7832&current=temperature_2m,relative_humidity_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FDhaka");
    const w = await wRes.json();
    weatherText = `🌡️ চট্টগ্রাম: এখন ${w.current.temperature_2m}°C (আর্দ্রতা ${w.current.relative_humidity_2m}%), আজ ${w.daily.temperature_2m_min[0]}°C–${w.daily.temperature_2m_max[0]}°C`;
  } catch (_) {}

  const feeds = [
    { name: "Prothom Alo", url: "https://www.prothomalo.com/feed" },
    { name: "The Daily Star", url: "https://www.thedailystar.net/frontpage/rss.xml" },
    { name: "TechCrunch", url: "https://techcrunch.com/feed/" }
  ];

  const headlines = [];
  for (const f of feeds) {
    try {
      const r = await fetch(f.url);
      const xml = await r.text();
      const titles = [...xml.matchAll(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)]
        .map((m) => m[1].trim())
        .slice(1, 4);
      if (titles.length) headlines.push(`*${f.name}:*\n• ${titles.join("\n• ")}`);
    } catch (_) {}
  }

  return `☀️ *দৈনিক ব্রিফিং (${getDhakaNowStr()})*\n\n${weatherText}\n\n${headlines.join("\n\n") || "নিউজ লোড করা যায়নি।"}`;
}

// -------------------- 2ND BRAIN & VOICE --------------------
async function processBrainInput(chatId, text) {
  const nowStr = getDhakaNowStr();
  const uid = String(chatId);
  const savedNotes = (DB.notes[uid] || []).slice(-25);
  const savedRems = (DB.reminders[uid] || []).filter((r) => !r.sent);
  const prompt = `You are MD Taimur Alam's personal AI assistant. Current time in Chattogram (UTC+6): ${nowStr}.
Saved Notes: ${JSON.stringify(savedNotes)}
Pending Reminders: ${JSON.stringify(savedRems)}
Analyze this message (Bangla/Banglish/English): "${text}"
If the user asks about their saved notes or reminders, answer from Saved Notes / Pending Reminders with intent "question".
Return ONLY valid JSON:
{
  "intent": "note" | "reminder" | "news" | "question",
  "summary": "short clear summary in Bengali",
  "remind_at": "YYYY-MM-DD HH:MM or empty",
  "reply": "helpful short response in Bengali"
}`;

  const raw = await callGemini([{ text: prompt }]);
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return sendMsg(chatId, raw);

  const parsed = JSON.parse(jsonMatch[0]);
  if (parsed.intent === "news") {
    const brief = await getDailyBriefing();
    return sendMsg(chatId, brief, getMainMenuKeyboard());
  }
  if (parsed.intent === "reminder" && parsed.remind_at) {
    if (!DB.reminders[uid]) DB.reminders[uid] = [];
    DB.reminders[uid].push({ id: Date.now().toString(36), text: parsed.summary, at: parsed.remind_at, sent: false });
    saveDB(DB);
    return sendMsg(chatId, `⏰ *রিমাইন্ডার সেট হয়েছে!*\n📌 ${parsed.summary}\n🕒 সময়: ${parsed.remind_at}`, getMainMenuKeyboard());
  }
  if (parsed.intent === "note") {
    if (!DB.notes[uid]) DB.notes[uid] = [];
    DB.notes[uid].push({ id: Date.now().toString(36), text: parsed.summary, at: nowStr });
    saveDB(DB);
    return sendMsg(chatId, `📝 *নোট সেভ হয়েছে!*\n"${parsed.summary}"`, getMainMenuKeyboard());
  }
  return sendMsg(chatId, parsed.reply || raw, getMainMenuKeyboard());
}

// -------------------- SYNCFOOD PROMPT & BATCHING (MULTI-PHOTO + PDF) --------------------
const sfPhotoQueue = {};
const sfPhotoTimers = {};

function buildSyncFoodPrompt(convType, vat, pageCountText) {
  const cols = SCHEMAS[convType] || SCHEMAS.menu;
  if (convType === "inventory") {
    return `Extract EVERY inventory/stock item from ${pageCountText} into exact SyncFood Inventory CSV format.
Header MUST be: ${cols.join(",")}
Rules: Put item name in 'item', unit in 'unit' (kg, g, l, ml, pcs), numeric qty in 'qty_on_hand' (default 0 if missing), numeric cost in 'unit_cost' (default 0 if missing), 'reorder_level' (default 5), 'category'. Deduplicate identical items. Output ONLY raw CSV without markdown.`;
  }
  if (convType === "recipes") {
    return `Extract EVERY menu recipe/ingredient mapping from ${pageCountText} into exact SyncFood Recipes CSV format.
Header MUST be: ${cols.join(",")}
Rules: Put dish name in 'menu_item', ingredient in 'ingredient', numeric quantity in 'qty', unit in 'unit', portion in 'portion' (default Regular). Output ONLY raw CSV without markdown.`;
  }
  return `Extract EVERY unique menu item, category, and price from ${pageCountText} into exact SyncFood 17-column CSV format.
Header MUST be: ${cols.join(",")}
Rules:
- Put category in 'category', item name in 'item', numeric base price in 'price'.
- Set code like SF-001, SF-002...; tax_percent=${vat || "0"}; tax_inclusive=no; sc_exempt=no; discount_exempt=no; active=yes; type=single (or combo for combos).
- For multiple sizes (e.g. 9"/12" or Regular/Large), put base price in 'price' and '9"=390|12"=510' in 'portions'.
- Put 1,2,3... in 'sort_order'. Deduplicate repeated items.
- Output ONLY raw CSV without markdown or explanations.`;
}

async function processSyncFoodBatch(chatId) {
  const uid = String(chatId);
  const queue = sfPhotoQueue[uid] || [];
  sfPhotoQueue[uid] = [];
  if (!queue.length) return;

  const st = getUserState(chatId);
  const convType = st.sfType || "menu";
  await sendMsg(chatId, `⏳ ${queue.length}টি ছবি বিশ্লেষণ করে SyncFood (${convType.toUpperCase()}) CSV বানানো হচ্ছে...`);

  try {
    const parts = [{ text: buildSyncFoodPrompt(convType, st.vat, `these ${queue.length} menu image(s)`) }];
    for (const item of queue) {
      const file = await downloadTgFile(item.fileId);
      if (file) parts.push({ inline_data: { mime_type: item.mime || "image/jpeg", data: file.base64 } });
    }
    const csv = await callGemini(parts);
    const cleanCsv = csv.replace(/```csv|```/gi, "").trim();
    const rowCount = Math.max(0, cleanCsv.split(/\r?\n/).filter((l) => l.trim()).length - 1);
    if (rowCount <= 0) {
      return sendMsg(chatId, "⚠️ ছবি থেকে কোনো আইটেম পাওয়া যায়নি। পরিষ্কার ছবি দিয়ে আবার চেষ্টা করুন।", getSyncFoodKeyboard(st));
    }
    return sendCsvDocument(
      chatId,
      `syncfood_${convType}_${Date.now()}.csv`,
      cleanCsv,
      `✅ ${queue.length}টি ছবি থেকে ${rowCount}টি আইটেমের SyncFood ${convType.toUpperCase()} CSV তৈরি!`
    );
  } catch (e) {
    return sendMsg(chatId, `❌ CSV বানাতে সমস্যা হয়েছে: ${e.message}`, getSyncFoodKeyboard(st));
  }
}

async function handleDocument(chatId, msg) {
  const doc = msg.document;
  if (!doc) return;
  const mime = String(doc.mime_type || "").toLowerCase();
  const fname = String(doc.file_name || "").toLowerCase();
  const isPdf = mime === "application/pdf" || fname.endsWith(".pdf");
  const isImg = mime.startsWith("image/");
  if (!isPdf && !isImg) {
    return sendMsg(chatId, "⚠️ শুধু **PDF ফাইল** অথবা **ছবি** পাঠান।");
  }
  if (doc.file_size && doc.file_size > 19 * 1024 * 1024) {
    return sendMsg(chatId, "⚠️ ফাইলটি ১৯ MB-এর বেশি। অনুগ্রহ করে ছোট PDF বা কয়েকটি ছবি করে পাঠান।");
  }

  const st = getUserState(chatId);
  if (isImg && st.mode === "syncfood") {
    const uid = String(chatId);
    if (!sfPhotoQueue[uid]) sfPhotoQueue[uid] = [];
    sfPhotoQueue[uid].push({ fileId: doc.file_id, mime });
    clearTimeout(sfPhotoTimers[uid]);
    sfPhotoTimers[uid] = setTimeout(() => processSyncFoodBatch(chatId), 3000);
    return;
  }

  const convType = st.sfType || "menu";
  await sendMsg(chatId, `⏳ PDF ফাইলটি (${doc.file_name || "menu.pdf"}) পড়ে SyncFood ${convType.toUpperCase()} CSV বানানো হচ্ছে...`);
  try {
    const file = await downloadTgFile(doc.file_id);
    if (!file) return sendMsg(chatId, "❌ PDF ডাউনলোড করা যায়নি।");
    const prompt = buildSyncFoodPrompt(convType, st.vat, "this complete PDF document (all pages)");
    const csv = await callGemini([
      { text: prompt },
      { inline_data: { mime_type: isPdf ? "application/pdf" : mime, data: file.base64 } }
    ]);
    const cleanCsv = csv.replace(/```csv|```/gi, "").trim();
    const rowCount = Math.max(0, cleanCsv.split(/\r?\n/).filter((l) => l.trim()).length - 1);
    if (rowCount <= 0) {
      return sendMsg(chatId, "⚠️ PDF থেকে কোনো আইটেম পাওয়া যায়নি।", getSyncFoodKeyboard(st));
    }
    return sendCsvDocument(
      chatId,
      `syncfood_${convType}_${Date.now()}.csv`,
      cleanCsv,
      `✅ PDF থেকে ${rowCount}টি আইটেমের SyncFood ${convType.toUpperCase()} CSV তৈরি!`
    );
  } catch (e) {
    return sendMsg(chatId, `❌ PDF প্রসেস করতে সমস্যা হয়েছে: ${e.message}`, getSyncFoodKeyboard(st));
  }
}

async function handlePhoto(chatId, msg) {
  const st = getUserState(chatId);
  const photo = msg.photo[msg.photo.length - 1];

  if (st.mode === "syncfood") {
    const uid = String(chatId);
    if (!sfPhotoQueue[uid]) sfPhotoQueue[uid] = [];
    sfPhotoQueue[uid].push({ fileId: photo.file_id, mime: "image/jpeg" });
    clearTimeout(sfPhotoTimers[uid]);
    if (sfPhotoQueue[uid].length === 1) {
      await sendMsg(chatId, "📥 ছবি রিসিভ হয়েছে! আরও ছবি থাকলে পাঠাতে থাকুন—৩ সেকেন্ড পর সবগুলো একসাথে CSV বানানো হবে।");
    }
    sfPhotoTimers[uid] = setTimeout(() => processSyncFoodBatch(chatId), 3000);
    return;
  }

  const file = await downloadTgFile(photo.file_id);
  if (!file) return sendMsg(chatId, "❌ ছবি ডাউনলোড করা যায়নি।");
  await sendMsg(chatId, "🔍 রিসিট/কার্ড স্ক্যান করা হচ্ছে...");
  const scanPrompt = `Inspect this image (receipt, bill, or visiting card). Extract key details (total cost, items, or name/phone/company) concisely in Bengali.`;
  const summary = await callGemini([
    { text: scanPrompt },
    { inline_data: { mime_type: "image/jpeg", data: file.base64 } }
  ]);
  const uid = String(chatId);
  if (!DB.notes[uid]) DB.notes[uid] = [];
  DB.notes[uid].push({ id: Date.now().toString(36), text: summary, at: getDhakaNowStr() });
  saveDB(DB);
  return sendMsg(chatId, `📸 *স্ক্যান ও সেভ সম্পন্ন!*\n\n${summary}`, getMainMenuKeyboard());
}

async function handleVoice(chatId, msg) {
  const voice = msg.voice || msg.audio;
  const file = await downloadTgFile(voice.file_id);
  if (!file) return sendMsg(chatId, "❌ ভয়েস ফাইল পড়া যায়নি।");

  await sendMsg(chatId, "🎙️ ভয়েস মেসেজ শোনা হচ্ছে...");
  const transcript = await callGemini([
    { text: "Transcribe this Bangla/Banglish/English audio accurately in text only." },
    { inline_data: { mime_type: "audio/ogg", data: file.base64 } }
  ]);
  await sendMsg(chatId, `🗣️ আপনি বলেছেন: _"${transcript}"_`);
  return processBrainInput(chatId, transcript);
}

// -------------------- CALLBACK & UPDATE ROUTER --------------------
async function handleCallback(cb) {
  const chatId = cb.message.chat.id;
  const data = cb.data;
  await tgCall("answerCallbackQuery", { callback_query_id: cb.id });

  const st = getUserState(chatId);
  const uid = String(chatId);

  if (data === "show_menu") {
    return sendMsg(chatId, "👇 যেকোনো অপশন বাছাই করুন:", getMainMenuKeyboard());
  }
  if (data === "mode_syncfood") {
    st.mode = "syncfood";
    if (!st.sfType) st.sfType = "menu";
    setUserState(chatId, st);
    return sendMsg(
      chatId,
      `🍽️ *SyncFood Converter চালু!*\nধরন: *${st.sfType.toUpperCase()}* | VAT: *${st.vat || "0"}%*\n\nএখন **১টি বা একসাথে অনেকগুলো ছবি** অথবা **PDF ফাইল** পাঠান:`,
      getSyncFoodKeyboard(st)
    );
  }
  if (data.startsWith("sf_type_")) {
    st.mode = "syncfood";
    st.sfType = data.replace("sf_type_", "");
    setUserState(chatId, st);
    return sendMsg(
      chatId,
      `✅ সিলেক্ট হয়েছে: *${st.sfType.toUpperCase()}* (VAT: *${st.vat || "0"}%*)\nএখন ছবি (১ বা একাধিক) অথবা PDF ফাইল পাঠান:`,
      getSyncFoodKeyboard(st)
    );
  }
  if (data.startsWith("vat_")) {
    st.vat = data.replace("vat_", "");
    setUserState(chatId, st);
    return sendMsg(
      chatId,
      `✅ VAT সেট হয়েছে: *${st.vat}%* (${(st.sfType || "menu").toUpperCase()})\nএখন ছবি বা PDF ফাইল পাঠান:`,
      getSyncFoodKeyboard(st)
    );
  }
  if (data === "mode_client") {
    st.mode = "client";
    setUserState(chatId, st);
    return sendMsg(chatId, "📊 *Client Sheet মোড চালু!*\nক্লায়েন্টের নাম, ফোন বা তথ্য জানতে লিখে পাঠান।");
  }
  if (data === "mode_brain") {
    st.mode = "brain";
    setUserState(chatId, st);
    return sendMsg(chatId, "🧠 *2nd Brain মোড চালু!*\nযেকোনো নোট, রিমাইন্ডার বা ভয়েস মেসেজ পাঠান।", getMainMenuKeyboard());
  }
  if (data === "action_news") {
    const brief = await getDailyBriefing();
    return sendMsg(chatId, brief, getMainMenuKeyboard());
  }
  if (data === "action_notes") {
    const notes = DB.notes[uid] || [];
    if (!notes.length) return sendMsg(chatId, "📝 এখনো কোনো নোট সেভ করা নেই।", getMainMenuKeyboard());
    const buttons = notes.slice(-5).map((n) => [{ text: `🗑️ ${n.text.slice(0, 28)}...`, callback_data: `delnote_${n.id}` }]);
    buttons.push([{ text: "⬅️ মেইন মেনু", callback_data: "show_menu" }]);
    const listText = notes.slice(-10).map((n, i) => `${i + 1}. ${n.text} _(${n.at})_`).join("\n");
    return sendMsg(chatId, `📝 *আপনার নোটস:*\n\n${listText}`, { inline_keyboard: buttons });
  }
  if (data.startsWith("delnote_")) {
    const id = data.replace("delnote_", "");
    DB.notes[uid] = (DB.notes[uid] || []).filter((n) => n.id !== id);
    saveDB(DB);
    return sendMsg(chatId, "✅ নোট মুছে ফেলা হয়েছে!", getMainMenuKeyboard());
  }
  if (data === "action_reminders") {
    const rems = DB.reminders[uid] || [];
    if (!rems.length) return sendMsg(chatId, "⏰ কোনো রিমাইন্ডার নেই।", getMainMenuKeyboard());
    const buttons = rems.slice(-5).map((r) => [{ text: `🗑️ ${r.text.slice(0, 25)} (${r.at})`, callback_data: `delrem_${r.id}` }]);
    buttons.push([{ text: "⬅️ মেইন মেনু", callback_data: "show_menu" }]);
    const listText = rems.map((r, i) => `${i + 1}. ⏰ ${r.text} — *${r.at}*`).join("\n");
    return sendMsg(chatId, `⏰ *আপনার রিমাইন্ডার:*\n\n${listText}`, { inline_keyboard: buttons });
  }
  if (data.startsWith("delrem_")) {
    const id = data.replace("delrem_", "");
    DB.reminders[uid] = (DB.reminders[uid] || []).filter((r) => r.id !== id);
    saveDB(DB);
    return sendMsg(chatId, "✅ রিমাইন্ডার মুছে ফেলা হয়েছে!", getMainMenuKeyboard());
  }
}

async function handleUpdate(upd) {
  try {
    if (upd.callback_query) return await handleCallback(upd.callback_query);
    const msg = upd.message;
    if (!msg) return;
    const chatId = msg.chat.id;
    const uid = String(chatId);
    const text = (msg.text || "").trim();

    if (text === SECRET_CODE) {
      DB.authorized[uid] = true;
      DB.newsSubs[uid] = true;
      saveDB(DB);
      return sendMsg(chatId, "🔓 *স্বাগতম! বট আনলক হয়েছে।*\nনিচের বাটন থেকে শুরু করুন:", getMainMenuKeyboard());
    }

    if (!DB.authorized[uid]) {
      return sendMsg(chatId, "🔒 বট ব্যবহার করতে অনুগ্রহ করে সিক্রেট কোড পাঠান।");
    }

    if (text === "/start" || text === "/menu") {
      return sendMsg(chatId, "🤖 *Taimur Soft Tech বট মেনু:*", getMainMenuKeyboard());
    }
    if (msg.photo) return await handlePhoto(chatId, msg);
    if (msg.document) return await handleDocument(chatId, msg);
    if (msg.voice || msg.audio) return await handleVoice(chatId, msg);

    const st = getUserState(chatId);
    if (st.mode === "client" || text.startsWith("/s ")) {
      const q = text.replace(/^\/s\s+/i, "");
      const res = await searchClientSheet(q);
      return sendMsg(chatId, res, getMainMenuKeyboard());
    }
    if (text) return await processBrainInput(chatId, text);
  } catch (e) {
    console.error("Update error:", e);
  }
}

// -------------------- SCHEDULER (REMINDERS & 8AM NEWS) --------------------
setInterval(async () => {
  const now = getDhakaNowStr();
  const today = now.slice(0, 10);
  const hour = getDhakaNow().getUTCHours();

  for (const uid of Object.keys(DB.reminders)) {
    for (const r of DB.reminders[uid]) {
      if (!r.sent && r.at <= now) {
        r.sent = true;
        saveDB(DB);
        await sendMsg(uid, `🔔 *রিমাইন্ডার অ্যালার্ট!*\n📌 ${r.text}`);
      }
    }
  }

  if (hour === MORNING_NEWS_HOUR && DB.lastNewsDate !== today) {
    DB.lastNewsDate = today;
    saveDB(DB);
    const brief = await getDailyBriefing();
    for (const uid of Object.keys(DB.newsSubs)) {
      if (DB.newsSubs[uid]) await sendMsg(uid, brief);
    }
  }
}, 60 * 1000);

// -------------------- EXPRESS SERVER --------------------
const app = express();
app.use(express.json({ limit: "10mb" }));

app.get("/", (_req, res) => {
  res.status(200).send("Taimur Soft Tech Telegram Bot is running 24/7!");
});

app.post("/webhook", async (req, res) => {
  res.sendStatus(200);
  await handleUpdate(req.body);
});

app.listen(PORT, async () => {
  console.log(`Server listening on port ${PORT}`);
  try {
    await loadCloudBackup();
  } catch (e) {
    console.error("Startup Cloud Load Error:", e.message);
  }
  if (BOT_TOKEN && !BOT_TOKEN.includes("PASTE_")) {
    if (RENDER_URL) {
      const hookUrl = `${RENDER_URL}/webhook`;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const r = await tgCall("setWebhook", { url: hookUrl });
          console.log("Webhook set:", hookUrl, r.ok);
          if (r.ok) break;
        } catch (e) {
          console.error(`Webhook attempt ${attempt} failed:`, e.message);
          await new Promise((res) => setTimeout(res, 2000));
        }
      }
    } else {
      console.log("No RENDER_EXTERNAL_URL found; starting local polling...");
      let offset = 0;
      setInterval(async () => {
        try {
          const data = await tgCall("getUpdates", { offset, timeout: 10 });
          if (data.ok && data.result?.length) {
            for (const u of data.result) {
              offset = u.update_id + 1;
              await handleUpdate(u);
            }
          }
        } catch (_) {}
      }, 2000);
    }
  }
});