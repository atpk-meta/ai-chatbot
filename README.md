# ATPK AI Chatbot

AI chatbot for a/TPK that supports LINE OA and Facebook Messenger from one shared chatbot core.

This repository keeps the existing Next.js/Vercel architecture and the existing webhook URLs:

- LINE: `/api/line-webhook`
- Facebook Messenger: `/api/facebook-webhook`

## Architecture

- GitHub: code only
- Vercel: deployment and webhook host
- Google Sheet `ATPK FAQ`: FAQ source through public CSV
- Google Docs `ATPK Knowledge`: long-form knowledge through public text export
- Google Sheet `Chatbot Memories`: persistent memory through Apps Script Web App
- Gemini: LLM response generation

The chatbot reads FAQ before Gemini. Memory write failures do not stop replies.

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

`FB_PAGE_ID` and `FB_PAGE_ACCESS_TOKEN` are supported as aliases for `FACEBOOK_PAGE_ID` and `FACEBOOK_PAGE_ACCESS_TOKEN`.

## Google Sheet: ATPK FAQ

Publish the FAQ sheet as CSV and paste the URL into `SHEET_CSV_URL`.

Recommended columns:

```csv
หมวด,คำถาม,คำตอบ,status
course,คอร์สเรียน,สำหรับรายละเอียดคอร์สเรียนที่มีสอนตอนนี้ สามารถกดดูรายละเอียดได้ที่เมนูด้านล่างเลยครับ,approved
pricing,ราคาเท่าไหร่,ถ้าเป็นคอร์ส VDO ราคา 2,900 บาทครับ,approved
```

Rows with `status=pending` are ignored by the bot.

## Google Docs: ATPK Knowledge

Use a public Google Docs URL in `KNOWLEDGE_DOC_URL`. The app converts normal `/document/d/{DOC_ID}/edit` URLs to text export format automatically.

If no URL is configured, the bot uses `KNOWLEDGE_TEXT` as fallback.

## Chatbot Memories

Create a Google Sheet named `Chatbot Memories`, open Apps Script, and use the snippet in [docs/apps-script-memory.md](docs/apps-script-memory.md).

The Apps Script Web App stores:

- users
- bot state
- conversation messages
- unanswered questions

Memory key format:

- `line:<LINE_USER_ID>`
- `facebook:<FACEBOOK_SENDER_ID>`

## Customer Segments

The chatbot classifies customers without slowing normal replies:

- `general`: course or general inquiry
- `agency`: brand, sponsorship, product review, hired video, speaker request
- `student`: existing student/customer support
- `unknown`: not enough information

Rules run first. Gemini classifier is used only when needed and has a short timeout.

Behavior:

- General: answer from FAQ/Knowledge and guide to next step.
- Agency: ask for brief and hand off for pricing/schedule.
- Student: ask for registered name/phone if needed and prioritize support.
- Unknown: answer normally or ask a clarifying question.

## Handoff

- `/bot off`: pause the bot for that user.
- `/bot on`: resume the bot.
- Human/admin replies pause the bot for 6 hours.
- Fallback/handoff pauses the bot for 3 hours.
- Bot pause state is mirrored to Chatbot Memories through Apps Script.

## Webhook Setup

LINE webhook URL:

```text
https://YOUR_VERCEL_DOMAIN/api/line-webhook
```

Facebook callback URL:

```text
https://YOUR_VERCEL_DOMAIN/api/facebook-webhook
```

For Facebook verification, use the same value in Meta Dashboard and `FB_VERIFY_TOKEN`.

## Testing Checklist

- LINE message that exists in FAQ returns FAQ answer.
- Facebook message that exists in FAQ returns FAQ answer.
- Agency inquiry asks for brief and hands off.
- Student support question asks for registered name/phone and does not sell course immediately.
- Unknown business-specific question uses safe fallback/handoff.
- `/bot off` pauses replies.
- `/bot on` resumes replies.
- If `MEMORY_WEBHOOK_URL` is unavailable, bot still replies safely.

## Commands

```bash
npm install
npm run lint
npm run build
```
