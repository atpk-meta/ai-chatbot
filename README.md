# ATPK AI Chatbot

AI Chatbot for **a/TPK** supporting **LINE OA** and **Facebook Messenger** from one shared chatbot core.

This repository implements a production-ready serverless Next.js architecture hosted on Vercel, integrating with public Google Sheets/Docs sources, Gemini LLM, and a persistent memory sync layer via Google Apps Script.

---

## 🛠️ Environment Variables

Copy `.env.example` to create `.env.local` and configure the following variables:

```env
# --- LINE Official Account ---
LINE_CHANNEL_ACCESS_TOKEN=your_line_channel_access_token
LINE_CHANNEL_SECRET=your_line_channel_secret

# --- Facebook Messenger ---
FACEBOOK_PAGE_ID=your_facebook_page_id
FACEBOOK_PAGE_ACCESS_TOKEN=your_facebook_page_access_token
FB_PAGE_ID=your_facebook_page_id (alias)
FB_PAGE_ACCESS_TOKEN=your_facebook_page_access_token (alias)
FB_VERIFY_TOKEN=your_facebook_verify_token

# --- AI (Google Gemini) ---
GEMINI_API_KEY=your_gemini_api_key

# --- Public Google Sources ---
SHEET_CSV_URL=https://docs.google.com/spreadsheets/d/YOUR_SHEET_ID/export?format=csv
KNOWLEDGE_DOC_URL=https://docs.google.com/document/d/YOUR_DOC_ID/export?format=txt
KNOWLEDGE_TEXT=Optional fallback text if KNOWLEDGE_DOC_URL is not set

# --- Apps Script Persistent Memory ---
MEMORY_WEBHOOK_URL=https://script.google.com/macros/s/YOUR_APPS_SCRIPT_DEPLOYMENT_ID/exec
MEMORY_WEBHOOK_SECRET=your_configured_memory_secret

# --- Admin Controls ---
ADMIN_GROUP_ID=your_line_admin_group_id_for_handoff_alerts
ADMIN_LINE_USER_IDS=line_user_id_1,line_user_id_2
```

---

## 🗃️ Public Google Sources Setup

The chatbot uses public, non-authenticated Google endpoints to fetch its FAQ database and business knowledge. No Google Service Account JSON is required for normal chatbot execution.

### 1. Google Sheets: ATPK FAQ (CSV Export)
1. Create a Google Sheet containing your FAQ database.
2. Ensure you have the following column structures in the **first sheet**:
   * **Thai Layout**: `หมวด`, `คำถาม`, `คำตอบ`, `status`
   * **English Layout**: `category`, `question`, `answer`, `status`
3. Rows with `status=pending` are ignored by the bot. Only `status=approved` (or any other status) are read.
4. Click **File > Share > Publish to web**.
5. Select the first sheet and set format to **Comma-separated values (.csv)**, then copy the published URL into `SHEET_CSV_URL`.

### 2. Google Docs: ATPK Knowledge (Text Export)
1. Create a Google Document containing long-form business context.
2. In `KNOWLEDGE_DOC_URL`, paste the regular edit link (`https://docs.google.com/document/d/YOUR_DOC_ID/edit`). The application automatically converts it to the public plain text export format.
3. If no URL is set, `KNOWLEDGE_TEXT` is used as a static fallback.

---

## 💾 Chatbot Memories: Google Apps Script Web App

To persist conversation history, bot handoff status, and segment classifications, set up a Google Sheet named **Chatbot Memories** with a Google Apps Script Web App.

### Setup Instructions
1. Create a Google Sheet named `Chatbot Memories`.
2. Click **Extensions > Apps Script**.
3. Paste the following script code into `Code.gs`:

```javascript
const USERS = "Users";
const BOT_STATES = "Bot_States";
const MESSAGES = "Messages";
const UNANSWERED = "Unanswered_Questions";

function doGet(e) {
  try {
    assertSecret_(e.parameter.secret);
    if (e.parameter.action !== "get_memory" && e.parameter.action !== "getMemory") {
      return json_({ success: false, error: "UNKNOWN_ACTION" });
    }
    ensureSheets_();
    const memoryKey = e.parameter.memory_key || "";
    return json_({
      success: true,
      user: findByKey_(USERS, memoryKey),
      bot_state: findByKey_(BOT_STATES, memoryKey),
    });
  } catch (err) {
    return json_({ success: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || "{}");
    assertSecret_(body.secret);
    ensureSheets_();

    if (body.action === "upsert_user" || body.action === "upsertUser") {
      upsertJson_(USERS, body.user.memory_key, body.user);
      return json_({ success: true });
    }

    if (body.action === "upsert_bot_state" || body.action === "upsertBotState") {
      upsertJson_(BOT_STATES, body.bot_state.memory_key, body.bot_state);
      return json_({ success: true });
    }

    if (body.action === "append_message" || body.action === "appendMessage") {
      appendRow_(MESSAGES, [
        body.memory_key,
        body.role,
        body.message,
        body.intent || "",
        body.created_at || new Date().toISOString(),
      ]);
      return json_({ success: true });
    }

    if (body.action === "append_unanswered" || body.action === "appendUnansweredQuestion") {
      const q = body.question || {};
      appendRow_(UNANSWERED, [
        q.memory_key || "",
        q.platform || "",
        q.user_id || "",
        q.question || "",
        q.segment || "",
        q.reason || "",
        q.created_at || new Date().toISOString(),
      ]);
      return json_({ success: true });
    }

    return json_({ success: false, error: "UNKNOWN_ACTION" });
  } catch (err) {
    return json_({ success: false, error: String(err.message || err) });
  }
}

function assertSecret_(secret) {
  const expected = PropertiesService.getScriptProperties().getProperty("MEMORY_WEBHOOK_SECRET");
  if (!expected || secret !== expected) {
    throw new Error("UNAUTHORIZED");
  }
}

function ensureSheets_() {
  ensureSheet_(USERS, ["memory_key", "json", "updated_at"]);
  ensureSheet_(BOT_STATES, ["memory_key", "json", "updated_at"]);
  ensureSheet_(MESSAGES, ["memory_key", "role", "message", "intent", "created_at"]);
  ensureSheet_(UNANSWERED, ["memory_key", "platform", "user_id", "question", "segment", "reason", "created_at"]);
}

function ensureSheet_(name, headers) {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
}

function findByKey_(sheetName, key) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(sheetName);
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === key) {
      return JSON.parse(values[i][1] || "{}");
    }
  }
  return null;
}

function upsertJson_(sheetName, key, value) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(sheetName);
  const values = sheet.getDataRange().getValues();
  const row = [key, JSON.stringify(value), new Date().toISOString()];
  for (let i = 1; i < values.length; i++) {
    if (values[i][0] === key) {
      sheet.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return;
    }
  }
  sheet.appendRow(row);
}

function appendRow_(sheetName, row) {
  SpreadsheetApp.getActive().getSheetByName(sheetName).appendRow(row);
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
```

4. Go to **Project Settings** (gear icon) > **Script Properties** > Add a property:
   * **Property**: `MEMORY_WEBHOOK_SECRET`
   * **Value**: *Your secret key*
5. Click **Deploy > New Deployment**.
   * **Type**: Web App
   * **Execute As**: Me
   * **Who has access**: Anyone
6. Click **Deploy**, authorize permissions, and copy the **Web App URL** into `MEMORY_WEBHOOK_URL` in Vercel.

### Web App Action Contract
The client makes requests using the following snake_case action protocols (supporting legacy camelCase as fallback):
* `get_memory`: Queries the current state and user data.
* `append_message`: Records conversation logs for users, assistants, and admins.
* `upsert_user`: Upserts primary customer segmentation tags.
* `upsert_bot_state`: Saves handoff pause status, timeouts, and segments.
* `append_unanswered`: Registers questions that hit fallback for manual admin reviews.

---

## 🚀 Webhook Integrations

### 1. LINE Official Account Setup
* Webhook URL: `https://YOUR_VERCEL_DOMAIN/api/line-webhook`
* Verification: Enabled in LINE Developers Console.
* Admin Commands (send from configured `ADMIN_LINE_USER_IDS` to LINE OA):
  * `/bot off` - Pauses the bot, putting it in active human handoff state (6 hours).
  * `/bot on` - Instantly reactivates the bot.

### 2. Facebook Messenger Setup
* Callback URL: `https://YOUR_VERCEL_DOMAIN/api/facebook-webhook`
* Verification: Verify Token matches the Vercel env variable `FB_VERIFY_TOKEN`.
* Echo System: Standard replies sent from the Facebook Page Inbox trigger echo events, which automatically pause the bot for 6 hours (`human_active`) to prevent AI replies from interfering with human support agents.

---

## 👥 Customer Segmentation

The core chatbot utilizes a smart customer classification system to group incoming enquiries into 4 distinct buckets:
1. `general`: Generic interest in courses or learning.
2. `agency`: Business inquiries, sponsorships, reviews, speaker requests, video hires.
3. `student`: Existing active student queries (access issues, payments, logins).
4. `unknown`: Default state when context is low.

### Smart Segment Rules
* **Memory First**: If the customer already has a strong primary segment (`agency` or `student`) stored in the memory layer, it is stably preserved. We do **not** downgrade primary segments aggressively.
* **Rules First**: Checks rule-based keyword matching first before invoking any LLM, keeping latency and API costs low.
* **Gemini fallback**: Gemini is called only when memory is empty and keywords do not match. If the AI's confidence threshold is `< 0.75`, it defaults safely to `unknown`.

---

## ⚡ Voice, Performance & Safety

* **Voice**: Polite, concise, confident, and professional Thai tone using the **"ครับ"** / **"ครับผม"** polite particles.
* **FAQ Priority**: Standard FAQ questions published in your sheet are matched with keyword and semantic triggers first. If a match is found, it bypasses LLM generation, ensuring 100% accurate, cost-free, and rapid responses.
* **Gemini Prompt**: Formulates system state, recent conversation context, customer segments, public Docs knowledge, and public CSV FAQ rows. Strict rules prohibit the bot from inventing prices, payment details, or personal records.
* **Graceful Failures**: If the Apps Script memory layer fails or times out (capped at 1200ms), the bot continues to reply safely without blocking.

---

## 🚀 Testing Checklist

1. **Linter & Type Checking**: Ensure zero compilation issues.
   ```bash
   npm run lint
   npm run build
   ```
2. **LINE OA Verification**: Sending `/bot off` as admin pauses replies. Sending `/bot on` restores active status.
3. **Facebook Messenger Inbox Sync**: Confirm that page admin manual replies trigger echos and pause the bot for 6 hours.
4. **Memory Resilience**: Temporarily blanking `MEMORY_WEBHOOK_URL` does not crash chatbot webhooks, and replies continue to send safely.
5. **Tone Checks**: Responses use "ครับ" and do not contain any legacy "ค่ะ" or "นะคะ" strings.
