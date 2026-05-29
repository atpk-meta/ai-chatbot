# AI Chatbot for LINE OA and Facebook Messenger

Production chatbot for a/TPK. This repository is based on the proven `line-bot-ai` codebase and keeps the existing Next.js/Vercel webhook architecture while adding persistent memory and customer segmentation.

## Architecture

- GitHub repo: `atpk-meta/ai-chatbot`
- Deployment: Vercel
- LINE OA webhook: `/api/line-webhook`
- Facebook Messenger webhook: `/api/facebook-webhook`
- FAQ source: public Google Sheet CSV, `ATPK FAQ`
- Knowledge source: public Google Docs text export, `ATPK Knowledge`
- Memory source: Google Sheet `Chatbot Memories` through Apps Script Web App
- LLM: Gemini

The main chatbot does not require Google OAuth or Google Service Account. Service Account based helpers may exist for optional back-office sync tools, but normal webhook replies use public FAQ/Knowledge URLs and Apps Script memory only.

## Environment Variables

```env
LINE_CHANNEL_ACCESS_TOKEN=
LINE_CHANNEL_SECRET=
GEMINI_API_KEY=
SHEET_CSV_URL=
KNOWLEDGE_DOC_URL=
KNOWLEDGE_TEXT=
ADMIN_GROUP_ID=
ADMIN_LINE_USER_IDS=
FACEBOOK_PAGE_ID=
FACEBOOK_PAGE_ACCESS_TOKEN=
FB_PAGE_ID=
FB_PAGE_ACCESS_TOKEN=
FB_VERIFY_TOKEN=
MEMORY_WEBHOOK_URL=
MEMORY_WEBHOOK_SECRET=
```

`FB_PAGE_ID` and `FB_PAGE_ACCESS_TOKEN` are supported aliases for `FACEBOOK_PAGE_ID` and `FACEBOOK_PAGE_ACCESS_TOKEN`.

Optional back-office sync variables, only needed if you use the old Google Sheets API sync endpoints:

```env
GOOGLE_SERVICE_ACCOUNT_JSON=
GOOGLE_SERVICE_ACCOUNT_EMAIL=
GOOGLE_PRIVATE_KEY=
GOOGLE_SHEET_ID=
```

## LINE Setup

Set the LINE webhook URL in LINE Developers:

```text
https://YOUR_VERCEL_DOMAIN/api/line-webhook
```

Required LINE env:

- `LINE_CHANNEL_ACCESS_TOKEN`
- `LINE_CHANNEL_SECRET`

For admin commands, add comma-separated admin LINE user IDs:

```env
ADMIN_LINE_USER_IDS=Uxxxxxxxx,Uyyyyyyyy
```

Commands:

- `/bot off` pauses the bot for that user.
- `/bot on` resumes the bot for that user.

## Facebook Messenger Setup

Set the Facebook callback URL:

```text
https://YOUR_VERCEL_DOMAIN/api/facebook-webhook
```

Set the same verify token in Meta and Vercel:

```env
FB_VERIFY_TOKEN=your_verify_token
```

Required Facebook env:

- `FACEBOOK_PAGE_ID` or `FB_PAGE_ID`
- `FACEBOOK_PAGE_ACCESS_TOKEN` or `FB_PAGE_ACCESS_TOKEN`
- `FB_VERIFY_TOKEN`

Facebook `message.is_echo === true` is treated as Page/Admin activity. The bot pauses for that customer and does not reply to the echo event.

## Vercel Setup

1. Import `atpk-meta/ai-chatbot`.
2. Add all required env vars.
3. Deploy.
4. Set LINE and Facebook webhook URLs to the deployed domain.
5. Test `/api/line-webhook` GET and Facebook webhook verification.

## ATPK FAQ Setup

Create or use Google Sheet `ATPK FAQ`, then publish it as CSV.

Recommended columns:

```csv
หมวด,คำถาม,คำตอบ,status
course,คอร์สเรียน,สำหรับรายละเอียดคอร์สเรียนที่มีสอนตอนนี้ สามารถกดดูรายละเอียดได้ที่เมนูด้านล่างเลยครับ,approved
pricing,ราคาเท่าไหร่,ถ้าเป็นคอร์ส VDO ราคา 2,900 บาทครับ,approved
```

Paste the public CSV URL into:

```env
SHEET_CSV_URL=
```

Rules:

- FAQ is the primary truth source.
- Pending FAQ rows are ignored.
- FAQ is cached to reduce latency.
- If FAQ fetch fails, the bot falls back safely and does not crash.

## ATPK Knowledge Setup

Create Google Docs `ATPK Knowledge` and publish/share it publicly.

You can use either the normal edit URL or text export URL:

```text
https://docs.google.com/document/d/DOC_ID/edit
https://docs.google.com/document/d/DOC_ID/export?format=txt
```

Set:

```env
KNOWLEDGE_DOC_URL=
KNOWLEDGE_TEXT=
```

`KNOWLEDGE_TEXT` is used only as fallback when the document URL is missing or unavailable.

## Chatbot Memories Apps Script

Memory is stored in Google Sheet `Chatbot Memories` through Apps Script Web App.

Required env:

```env
MEMORY_WEBHOOK_URL=
MEMORY_WEBHOOK_SECRET=
```

Memory key format:

- `line:<LINE_USER_ID>`
- `facebook:<FACEBOOK_SENDER_ID>`

Apps Script action contract:

- GET `action=get_memory`
- POST `action=append_message`
- POST `action=upsert_user`
- POST `action=upsert_bot_state`
- POST `action=append_unanswered`

Use the official snippet in [docs/apps-script-memory.md](docs/apps-script-memory.md).

Memory failures are non-blocking, so the bot can still reply when the Apps Script endpoint is slow or unavailable.

## Customer Segments

Segments:

- `general`: general interested customer
- `agency`: brand, sponsorship, hired video, product review, speaker request
- `student`: existing student/customer asking for support
- `unknown`: not enough information

Behavior:

- General: answer simply from FAQ/Knowledge and guide to the next step.
- Agency: ask for brief and hand off for pricing/schedule.
- Student: prioritize support, ask for registered name/phone if needed, do not sell immediately.
- Unknown: answer safely or ask a clarifying question.

Segmentation uses rules first, stored memory second, and Gemini classifier only when needed. Confidence threshold is `0.75`.

## Safety Rules

- Do not expose Google Sheet/Docs URLs, env values, raw JSON, or debug objects.
- Do not invent prices, schedules, payment status, student rights, promotions, or private records.
- If unsure, ask for details or hand off to a human.
- Keep replies short, polite, natural, and Thai.

## Testing Checklist

- LINE message with FAQ match returns FAQ answer.
- Facebook message with FAQ match returns FAQ answer.
- Agency inquiry asks for brief and routes to human for pricing/schedule.
- Student support question asks for registered name/phone and prioritizes support.
- Unknown business-specific question uses safe fallback/handoff.
- `/bot off` pauses replies.
- `/bot on` resumes replies.
- Facebook admin echo pauses bot for 6 hours.
- Memory webhook unavailable still allows safe replies.

## Development

```bash
npm install
npm run build
```

Optional:

```bash
npm run lint
```
