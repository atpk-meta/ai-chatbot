import {
  DEFAULT_REPLY,
  GEMINI_TIMEOUT_REPLY,
  SAFE_SYSTEM_BUSY_REPLY,
  SHEET_ERROR_REPLY,
  WEBHOOK_TOTAL_TIMEOUT_MS,
} from "./constants";
import {
  appendHistory,
  applyPersistentBotState,
  formatConversationHistory,
  getPersistentBotState,
  getMemory,
  getSystemState,
  markFallbackHandoff,
  markFallbackSent,
  markHumanActive,
  markKeywordResponse,
  setBotActive,
  shouldBotReply,
  updateSegmentState,
} from "./conversation-memory";
import { classifySegment, getSegmentSystemState } from "./customer-segment";
import { generateReply } from "./gemini";
import { findDirectFAQAnswer, findShortcutAnswer } from "./faq";
import { HANDOFF_REPLY, maskLineUserId, shouldHandoff } from "./handoff";
import { getKnowledgeText } from "./knowledge";
import { log } from "./log";
import * as memoryClient from "./memory-client";
import { sanitizeBotReply } from "./sanitize";
import { getFAQText } from "./sheet";

export interface IncomingMessageParams {
  platform: "line" | "facebook";
  userId: string;
  messageText: string;
  rawEvent: any;
}

export interface ChatbotResult {
  shouldReply: boolean;
  replyText?: string;
}

function getAdminLineUserIds(): string[] {
  return (process.env.ADMIN_LINE_USER_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function persistBotState(memoryKey: string, platform: "line" | "facebook", userId: string) {
  const state = getPersistentBotState(memoryKey);
  void memoryClient.upsertBotState({
    memory_key: memoryKey,
    platform,
    user_id: userId,
    ...state,
  });
}

function persistMessage(
  memoryKey: string,
  role: "user" | "assistant" | "admin",
  message: string,
  intent?: string,
) {
  void memoryClient.appendMessage(memoryKey, role, message, intent);
}

function getSegmentReply(segment: "general" | "agency" | "student" | "unknown"): string | null {
  if (segment === "agency") {
    return "ได้ครับ รบกวนส่งบรีฟงาน วัตถุประสงค์ แพลตฟอร์ม และช่วงเวลาที่ต้องการไว้ก่อนนะครับ เดี๋ยวคุณเอหรือทีมงานเช็กเรื่องราคาและคิวให้ครับ";
  }

  if (segment === "student") {
    return "ได้ครับ รบกวนแจ้งชื่อที่สมัครเรียนและเบอร์ติดต่อไว้ก่อนนะครับ เดี๋ยวทีมงานช่วยตรวจสอบสิทธิ์หรือการชำระเงินให้ครับ";
  }

  return null;
}

export async function handleIncomingMessage({
  platform,
  userId,
  messageText,
  rawEvent,
}: IncomingMessageParams): Promise<ChatbotResult> {
  const startTime = Date.now();
  const memoryKey = `${platform}:${userId}`;
  const userHash = maskLineUserId(userId);
  const userMessage = messageText;

  const persistentMemory = await memoryClient.getMemory(memoryKey);
  if (persistentMemory?.bot_state) {
    applyPersistentBotState(memoryKey, persistentMemory.bot_state);
  }
  void memoryClient.upsertUser({
    memory_key: memoryKey,
    platform,
    user_id: userId,
    primary_segment: persistentMemory?.bot_state?.primary_segment,
  });

  // Handle LINE Admin commands and status
  if (platform === "line") {
    const adminLineUserIds = getAdminLineUserIds();
    const adminMessage = Boolean(userId && adminLineUserIds.includes(userId));

    if (adminMessage) {
      appendHistory(memoryKey, { role: "admin", text: userMessage });
      persistMessage(memoryKey, "admin", userMessage);

      if (userMessage.trim().toLowerCase() === "/bot on") {
        setBotActive(memoryKey);
        persistBotState(memoryKey, platform, userId);
        log.info("handoff.admin_command_on", {
          platform,
          userId: userHash,
          action: "bot_on",
        });
        return { shouldReply: true, replyText: "บอทกลับมาทำงานแล้วครับ" };
      }

      if (userMessage.trim().toLowerCase() === "/bot off") {
        markHumanActive(memoryKey, "admin_command_off");
        persistBotState(memoryKey, platform, userId);
        log.info("handoff.admin_command_off", {
          platform,
          userId: userHash,
          action: "bot_off",
        });
        return { shouldReply: true, replyText: "ปิดบอทชั่วคราวแล้วครับ" };
      }

      markHumanActive(memoryKey, "human_replied");
      persistBotState(memoryKey, platform, userId);
      log.info("handoff.human_active", {
        platform,
        userId: userHash,
        reason: "line_admin_message",
      });
      return { shouldReply: false };
    }
  }

  // Retrieve segmented memory
  let memory = appendHistory(memoryKey, { role: "user", text: userMessage });
  persistMessage(memoryKey, "user", userMessage);
  const decision = shouldBotReply(memoryKey, memory);
  memory = decision.memory;

  // Handoff waiting confirmation
  if (decision.oneTimeReply) {
    const safeReply = sanitizeBotReply(decision.oneTimeReply);
    appendHistory(memoryKey, { role: "assistant", text: safeReply });
    persistMessage(memoryKey, "assistant", safeReply);
    persistBotState(memoryKey, platform, userId);
    log.info("handoff.waiting_confirmation_sent", {
      platform,
      userId: userHash,
      replyLength: safeReply.length,
    });
    return { shouldReply: true, replyText: safeReply };
  }

  // If bot is paused
  if (!decision.shouldBotReply) {
    log.info("handoff.bot_paused_no_reply", {
      platform,
      userId: userHash,
    });
    return { shouldReply: false };
  }

  const segment = await classifySegment({
    message: userMessage,
    existingPrimarySegment: memory.primarySegment,
  });
  memory = updateSegmentState(memoryKey, segment, memory);
  void memoryClient.upsertUser({
    memory_key: memoryKey,
    platform,
    user_id: userId,
    primary_segment: segment.primarySegment,
  });

  const segmentReply = getSegmentReply(segment.currentIntentSegment);
  if (segmentReply) {
    const safeReply = sanitizeBotReply(segmentReply);
    appendHistory(memoryKey, { role: "assistant", text: safeReply });
    persistMessage(memoryKey, "assistant", safeReply, segment.currentIntentSegment);
    markFallbackHandoff(memoryKey);
    persistBotState(memoryKey, platform, userId);
    log.info("segment.routed", {
      platform,
      userId: userHash,
      primarySegment: segment.primarySegment,
      currentIntentSegment: segment.currentIntentSegment,
      confidence: segment.confidence,
      source: segment.source,
    });
    return { shouldReply: true, replyText: safeReply };
  }

  // Check for smart handoff trigger
  if (shouldHandoff(userMessage)) {
    appendHistory(memoryKey, { role: "assistant", text: HANDOFF_REPLY });
    persistMessage(memoryKey, "assistant", HANDOFF_REPLY);
    markFallbackHandoff(memoryKey);
    persistBotState(memoryKey, platform, userId);

    // Push notification to LINE Admin group if available
    try {
      const channelAccessToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
      if (channelAccessToken) {
        const { Client } = await import("@line/bot-sdk");
        const client = new Client({ channelAccessToken });
        const adminGroupId = process.env.ADMIN_GROUP_ID;
        if (adminGroupId) {
          await client.pushMessage(adminGroupId, {
            type: "text",
            text: [
              `มีลูกค้าต้องการคุยกับแอดมินครับ (${platform})`,
              "",
              `Platform: ${platform.toUpperCase()}`,
              `UserID: ${userId}`,
              `ข้อความ: ${userMessage}`,
              "",
              platform === "line"
                ? "เข้าไปตอบที่ LINE Official Account Manager ได้เลยครับ"
                : "เข้าไปตอบที่ Facebook Page Inbox ได้เลยครับ",
            ].join("\n"),
          });
        }
      }
    } catch (error) {
      log.error("handoff.notify_failed", {
        err: error instanceof Error ? error.message : "unknown",
        userHash,
      });
    }

    log.info("handoff.routed", {
      platform,
      userId: userHash,
      inputLength: userMessage.length,
    });
    return { shouldReply: true, replyText: HANDOFF_REPLY };
  }

  // Load FAQ text
  let faqText: string;
  try {
    faqText = await getFAQText();
  } catch (error) {
    log.error("sheet.load_failed", {
      err: error instanceof Error ? error.message : "unknown",
      userHash,
    });
    appendHistory(memoryKey, { role: "assistant", text: SHEET_ERROR_REPLY });
    persistMessage(memoryKey, "assistant", SHEET_ERROR_REPLY);
    markFallbackSent(memoryKey);
    persistBotState(memoryKey, platform, userId);
    return { shouldReply: true, replyText: SHEET_ERROR_REPLY };
  }

  // Match keyword/shortcut answers
  let reply = DEFAULT_REPLY;
  let knowledgeText = "";
  try {
    reply = findDirectFAQAnswer(userMessage, faqText) ?? DEFAULT_REPLY;
    if (reply === DEFAULT_REPLY) {
      reply = findShortcutAnswer(userMessage, faqText) ?? DEFAULT_REPLY;
    }

    if (reply === DEFAULT_REPLY) {
      knowledgeText = await getKnowledgeText();
      reply = findShortcutAnswer(userMessage, faqText, knowledgeText) ?? DEFAULT_REPLY;
    }

    // Call Gemini if needed
    if (reply === DEFAULT_REPLY) {
      if (Date.now() - startTime > WEBHOOK_TOTAL_TIMEOUT_MS - 7000) {
        log.warn("webhook.skip_gemini_not_enough_time", {
          elapsedMs: Date.now() - startTime,
          fallbackReason: "not_enough_webhook_time",
        });
        reply = SAFE_SYSTEM_BUSY_REPLY;
      } else {
        memory = getMemory(memoryKey);
        const lastMessages = formatConversationHistory(memory);
        const systemState = [
          getSystemState(memory),
          getSegmentSystemState(segment),
        ].join("\n");
        reply = await generateReply(
          userMessage,
          faqText,
          knowledgeText,
          lastMessages,
          systemState,
        );
      }
    } else {
      markKeywordResponse(memoryKey, userMessage);
      log.info("faq.direct_match", {
        userHash,
        inputLength: userMessage.length,
        replyLength: reply.length,
      });
    }
  } catch (error) {
    log.error("gemini.failed", {
      err: error instanceof Error ? error.message : "unknown",
      userHash,
    });
  }

  // Sanitize reply and update handoff states
  const safeReply = sanitizeBotReply(reply);
  appendHistory(memoryKey, { role: "assistant", text: safeReply });
  persistMessage(memoryKey, "assistant", safeReply, segment.currentIntentSegment);

  if (safeReply === DEFAULT_REPLY) {
    markFallbackHandoff(memoryKey);
    void memoryClient.appendUnansweredQuestion({
      memory_key: memoryKey,
      platform,
      user_id: userId,
      question: userMessage,
      segment: segment.primarySegment,
      reason: "fallback",
    });
  } else if (
    safeReply === SAFE_SYSTEM_BUSY_REPLY ||
    safeReply === GEMINI_TIMEOUT_REPLY ||
    safeReply === SHEET_ERROR_REPLY
  ) {
    markFallbackSent(memoryKey);
  }
  persistBotState(memoryKey, platform, userId);

  log.info("reply.sent", {
    platform,
    userId: userHash,
    inputLength: userMessage.length,
    replyLength: safeReply.length,
    durationMs: Date.now() - startTime,
  });

  return { shouldReply: true, replyText: safeReply };
}
