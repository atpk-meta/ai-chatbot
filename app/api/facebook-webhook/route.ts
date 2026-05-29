import { NextResponse } from "next/server";
import { handleIncomingMessage } from "@/lib/chatbot-core";
import { sendFacebookMessage } from "@/lib/facebook";
import { getPersistentBotState, markHumanActive } from "@/lib/conversation-memory";
import { upsertBotState } from "@/lib/memory-client";

export const runtime = "nodejs";

export function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verifyToken = process.env.FB_VERIFY_TOKEN;

  if (mode === "subscribe" && token === verifyToken) {
    console.log("Facebook webhook verified successfully!");
    return new Response(challenge, { status: 200 });
  }

  console.warn("Facebook webhook verification failed: Token mismatch or invalid mode.");
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    console.log("Facebook webhook received event:", JSON.stringify(body, null, 2));

    if (body.object === "page") {
      for (const entry of body.entry) {
        if (!entry.messaging) continue;
        for (const event of entry.messaging) {
          if (event.message) {
            const isEcho = event.message.is_echo === true;
            const text = event.message.text || "";
            // If echo, the page/admin replied. The destination user is event.recipient.id.
            // If not echo, the user sent a message. The sender user is event.sender.id.
            const userId = isEcho ? event.recipient?.id : event.sender?.id;

            if (!userId) continue;

            const memoryKey = `facebook:${userId}`;

            if (isEcho) {
              // Mark human active (bot pauses for 6 hours)
              markHumanActive(memoryKey, "human_replied");
              void upsertBotState({
                memory_key: memoryKey,
                platform: "facebook",
                user_id: userId,
                ...getPersistentBotState(memoryKey),
              });
              console.log(`Facebook admin echo received. Pausing bot for 6 hours for memoryKey: ${memoryKey}`);
              continue;
            }

            // Ignore empty messages, attachments, delivery, and read events
            if (!text.trim() || event.message.attachments) {
              console.log("Ignoring empty message or attachment event from Facebook");
              continue;
            }

            // Call chatbot core logic
            const result = await handleIncomingMessage({
              platform: "facebook",
              userId,
              messageText: text,
              rawEvent: event,
            });

            if (result.shouldReply && result.replyText) {
              await sendFacebookMessage(userId, result.replyText);
            }
          }
        }
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Error processing Facebook webhook:", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
