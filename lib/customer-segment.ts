import { GoogleGenAI } from "@google/genai";
import { GEMINI_MODEL } from "./constants";
import { log } from "./log";
import type { CustomerSegment } from "./memory-client";

export interface SegmentResult {
  primarySegment: CustomerSegment;
  currentIntentSegment: CustomerSegment;
  confidence: number;
  source: "memory" | "rules" | "ai" | "default";
}

const AGENCY_KEYWORDS = [
  "จ้าง",
  "รีวิวสินค้า",
  "สปอนเซอร์",
  "sponsor",
  "brand",
  "แบรนด์",
  "agency",
  "วิทยากร",
  "speaker",
  "บรรยาย",
  "ทำคลิปให้",
  "ถ่ายคลิป",
  "เรท",
  "rate card",
  "ราคาโปรโมท",
];

const STUDENT_KEYWORDS = [
  "สมัครแล้ว",
  "นักเรียน",
  "เข้าเรียน",
  "เรียนไม่ได้",
  "จ่ายเงิน",
  "ชำระเงิน",
  "โอนแล้ว",
  "สลิป",
  "สิทธิ์",
  "เข้าไม่ได้",
  "ดูคอร์สไม่ได้",
  "รหัสผ่าน",
];

const GENERAL_KEYWORDS = [
  "คอร์ส",
  "เรียน",
  "ราคา",
  "สนใจ",
  "สอบถาม",
  "เริ่มต้น",
  "tiktok",
  "shopee",
  "lazada",
  "affiliate",
  "ai",
];

function containsAny(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((keyword) => lower.includes(keyword.toLowerCase()));
}

export function segmentByRules(text: string): SegmentResult | null {
  if (containsAny(text, AGENCY_KEYWORDS)) {
    return {
      primarySegment: "agency",
      currentIntentSegment: "agency",
      confidence: 0.9,
      source: "rules",
    };
  }

  if (containsAny(text, STUDENT_KEYWORDS)) {
    return {
      primarySegment: "student",
      currentIntentSegment: "student",
      confidence: 0.9,
      source: "rules",
    };
  }

  if (containsAny(text, GENERAL_KEYWORDS)) {
    return {
      primarySegment: "general",
      currentIntentSegment: "general",
      confidence: 0.8,
      source: "rules",
    };
  }

  return null;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return await Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("SEGMENT_TIMEOUT")), timeoutMs),
    ),
  ]);
}

export async function classifySegment(input: {
  message: string;
  existingPrimarySegment?: CustomerSegment;
}): Promise<SegmentResult> {
  const existingPrimarySegment = input.existingPrimarySegment;

  // 1. Use rule-based keyword matching first
  const ruleResult = segmentByRules(input.message);
  if (ruleResult) {
    let finalPrimary = ruleResult.primarySegment;
    
    // Do not overwrite a strong segment (agency or student) with a weaker one (general or unknown)
    const hasStrongExisting = existingPrimarySegment === "agency" || existingPrimarySegment === "student";
    const newIsWeaker = ruleResult.primarySegment === "general" || ruleResult.primarySegment === "unknown";
    
    if (hasStrongExisting && newIsWeaker) {
      finalPrimary = existingPrimarySegment;
    }
    
    return {
      ...ruleResult,
      primarySegment: finalPrimary,
      source: hasStrongExisting && newIsWeaker ? "memory" : "rules",
    };
  }

  // 2. Use stored segment from memory if available, to avoid calling LLM every message
  if (existingPrimarySegment && existingPrimarySegment !== "unknown") {
    return {
      primarySegment: existingPrimarySegment,
      currentIntentSegment: "unknown",
      confidence: 0.75,
      source: "memory",
    };
  }

  // 3. Call AI classifier if no keywords matched and no memory exists
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      primarySegment: existingPrimarySegment || "unknown",
      currentIntentSegment: "unknown",
      confidence: 0.5,
      source: "default",
    };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await withTimeout(
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          "Classify this Thai chatbot message as JSON only.",
          'Schema: {"segment":"general|agency|student|unknown","confidence":0-1}',
          "agency = brand, sponsorship, hired content, product review, speaker request",
          "student = existing customer asking for access, payment, rights, course support",
          "general = course interest or general learning inquiry",
          `Message: ${input.message}`,
        ].join("\n"),
        config: { temperature: 0, maxOutputTokens: 64 },
      }),
      1000,
    );

    const raw = (response.text || "").replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(raw) as { segment?: CustomerSegment; confidence?: number };
    const confidence = Number(parsed.confidence || 0);
    const segment =
      parsed.segment === "agency" ||
      parsed.segment === "student" ||
      parsed.segment === "general"
        ? parsed.segment
        : "unknown";

    let finalPrimary: CustomerSegment = segment;
    if (confidence < 0.75) {
      finalPrimary = existingPrimarySegment || "unknown";
    }

    return {
      primarySegment: finalPrimary,
      currentIntentSegment: segment,
      confidence,
      source: "ai",
    };
  } catch (error) {
    log.warn("segment.ai_failed", {
      err: error instanceof Error ? error.message : "unknown",
    });
    return {
      primarySegment: existingPrimarySegment || "unknown",
      currentIntentSegment: "unknown",
      confidence: 0.5,
      source: "default",
    };
  }
}

export function getSegmentSystemState(result: SegmentResult): string {
  return [
    `primarySegment: ${result.primarySegment}`,
    `currentIntentSegment: ${result.currentIntentSegment}`,
    `segmentConfidence: ${result.confidence}`,
    `segmentSource: ${result.source}`,
  ].join("\n");
}
