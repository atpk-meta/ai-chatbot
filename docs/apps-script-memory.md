# Apps Script Memory Webhook

Use this Apps Script with a Google Sheet named `Chatbot Memories`.

Required tabs:

- `Users`
- `Bot_States`
- `Recent_Messages`
- `Unanswered_Questions`

Deploy as Web App:

- Execute as: Me
- Who has access: Anyone with the link

Set Script Property:

```text
MEMORY_WEBHOOK_SECRET=your-secret
```

Use the Web App URL in Vercel as `MEMORY_WEBHOOK_URL`.

```javascript
const USERS = "Users";
const BOT_STATES = "Bot_States";
const MESSAGES = "Recent_Messages";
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
