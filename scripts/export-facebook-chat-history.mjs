import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const pageAccessToken =
  process.env.FB_PAGE_ACCESS_TOKEN || process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
const pageId = process.env.FB_PAGE_ID || process.env.FACEBOOK_PAGE_ID;
const monthsBack = Number(process.env.FB_EXPORT_MONTHS || 3);
const pageDelayMs = Number(process.env.FB_EXPORT_PAGE_DELAY_MS || 300);
const maxPages = Number(process.env.FB_EXPORT_MAX_PAGES || 200);

if (!pageAccessToken || !pageId) {
  console.error(
    "Missing FB_PAGE_ACCESS_TOKEN/FACEBOOK_PAGE_ACCESS_TOKEN or FB_PAGE_ID/FACEBOOK_PAGE_ID",
  );
  process.exit(1);
}

const sinceDate = new Date();
sinceDate.setMonth(sinceDate.getMonth() - monthsBack);
const sinceMs = sinceDate.getTime();
const outputPath =
  process.env.FB_EXPORT_OUTPUT ||
  join(
    homedir(),
    "Downloads",
    `facebook-chat-history-${new Date().toISOString().slice(0, 10)}.csv`,
  );

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function csvCell(value) {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function buildConversationsUrl(nextUrl) {
  if (nextUrl) {
    return nextUrl;
  }

  const url = new URL(`https://graph.facebook.com/v20.0/${pageId}/conversations`);
  url.searchParams.set(
    "fields",
    "id,updated_time,messages.limit(100){id,message,from,created_time,attachments,sticker}",
  );
  url.searchParams.set("limit", "50");
  url.searchParams.set("access_token", pageAccessToken);
  return url.toString();
}

function isPageMessage(message) {
  return message?.from?.id === pageId;
}

function hasAttachmentOrSticker(message) {
  return Boolean(message?.sticker || message?.attachments?.data?.length);
}

const rows = [
  [
    "conversation_id",
    "message_id",
    "created_time",
    "sender_id",
    "sender_name",
    "sender_type",
    "message",
  ],
];

let nextUrl = null;
let conversationsProcessed = 0;
let messagesSaved = 0;

for (let page = 0; page < maxPages; page += 1) {
  const res = await fetch(buildConversationsUrl(nextUrl), { cache: "no-store" });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Facebook fetch failed: ${res.status} ${body.slice(0, 300)}`);
  }

  const payload = await res.json();
  const conversations = payload.data || [];
  if (!conversations.length) {
    break;
  }

  for (const conversation of conversations) {
    conversationsProcessed += 1;
    const messages = conversation.messages?.data || [];

    for (const message of messages) {
      const createdMs = message.created_time
        ? new Date(message.created_time).getTime()
        : 0;

      if (createdMs && createdMs < sinceMs) {
        continue;
      }

      if (!message.message?.trim() || hasAttachmentOrSticker(message)) {
        continue;
      }

      rows.push([
        conversation.id,
        message.id,
        message.created_time || "",
        message.from?.id || "",
        message.from?.name || "",
        isPageMessage(message) ? "page" : "customer",
        message.message.trim(),
      ]);
      messagesSaved += 1;
    }
  }

  console.log(
    JSON.stringify({
      page: page + 1,
      conversationsProcessed,
      messagesSaved,
    }),
  );

  nextUrl = payload.paging?.next || null;
  if (!nextUrl) {
    break;
  }

  await delay(pageDelayMs);
}

const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
await writeFile(outputPath, `\uFEFF${csv}`, "utf8");

console.log(
  JSON.stringify({
    outputPath,
    conversationsProcessed,
    messagesSaved,
    since: sinceDate.toISOString(),
  }),
);
