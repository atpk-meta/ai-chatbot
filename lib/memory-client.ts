import { log } from "./log";

const MEMORY_TIMEOUT_MS = 1200;

export interface PersistentBotState {
  memory_key: string;
  platform?: "line" | "facebook";
  user_id?: string;
  primary_segment?: CustomerSegment;
  current_intent_segment?: CustomerSegment;
  segment_confidence?: number;
  handoff_status?: "bot_active" | "waiting_for_human" | "human_active";
  handoff_reason?: string;
  paused_until?: number;
  fallback_notice_sent?: boolean;
  updated_at?: string;
}

export interface PersistentUser {
  memory_key: string;
  platform: "line" | "facebook";
  user_id: string;
  primary_segment?: CustomerSegment;
  updated_at?: string;
}

export interface PersistentMemory {
  user?: PersistentUser;
  bot_state?: PersistentBotState;
}

export type CustomerSegment = "general" | "agency" | "student" | "unknown";

function getConfig(): { url: string; secret: string } | null {
  const url = process.env.MEMORY_WEBHOOK_URL;
  const secret = process.env.MEMORY_WEBHOOK_SECRET;
  if (!url || !secret) {
    return null;
  }

  return { url, secret };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs = MEMORY_TIMEOUT_MS): Promise<T> {
  return await Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("MEMORY_TIMEOUT")), timeoutMs),
    ),
  ]);
}

async function postMemory(action: string, payload: Record<string, unknown>): Promise<void> {
  const config = getConfig();
  if (!config) {
    return;
  }

  try {
    await withTimeout(
      fetch(config.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: config.secret,
          action,
          ...payload,
        }),
      }),
    );
  } catch (error) {
    log.warn("memory.write_failed", {
      action,
      err: error instanceof Error ? error.message : "unknown",
    });
  }
}

export async function getMemory(memoryKey: string): Promise<PersistentMemory | null> {
  const config = getConfig();
  if (!config) {
    return null;
  }

  try {
    const url = new URL(config.url);
    url.searchParams.set("secret", config.secret);
    url.searchParams.set("action", "getMemory");
    url.searchParams.set("memory_key", memoryKey);

    const response = await withTimeout(fetch(url, { cache: "no-store" }));
    if (!response.ok) {
      log.warn("memory.read_bad_status", { status: response.status });
      return null;
    }

    return (await response.json()) as PersistentMemory;
  } catch (error) {
    log.warn("memory.read_failed", {
      err: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
}

export async function appendMessage(
  memoryKey: string,
  role: "user" | "assistant" | "admin",
  message: string,
  intent?: string,
): Promise<void> {
  await postMemory("appendMessage", {
    memory_key: memoryKey,
    role,
    message,
    intent: intent || "",
    created_at: new Date().toISOString(),
  });
}

export async function upsertUser(user: PersistentUser): Promise<void> {
  await postMemory("upsertUser", {
    user: {
      ...user,
      updated_at: new Date().toISOString(),
    },
  });
}

export async function upsertBotState(botState: PersistentBotState): Promise<void> {
  await postMemory("upsertBotState", {
    bot_state: {
      ...botState,
      updated_at: new Date().toISOString(),
    },
  });
}

export async function appendUnansweredQuestion(question: {
  memory_key: string;
  platform: "line" | "facebook";
  user_id: string;
  question: string;
  segment?: CustomerSegment;
  reason?: string;
}): Promise<void> {
  await postMemory("appendUnansweredQuestion", {
    question: {
      ...question,
      created_at: new Date().toISOString(),
    },
  });
}
