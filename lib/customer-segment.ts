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
  const ruleResult = segmentByRules(input.message);
  if (ruleResult) {
    const existingPrimarySegment = input.existingPrimarySegment;
    const keepExisting =
      existingPrimarySegment &&
      existingPrimarySegment !== "unknown" &&
      ruleResult.confidence < 0.75;
    return keepExisting
      ? { ...ruleResult, primarySegment: existingPrimarySegment, source: "memory" }
      : ruleResult;
  }

  if (input.existingPrimarySegment && input.existingPrimarySegment !== "unknown") {
    return {
      primarySegment: input.existingPrimarySegment,
      currentIntentSegment: "unknown",
      confidence: 0.7,
      source: "memory",
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      primarySegment: "unknown",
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

    if (confidence < 0.75) {
      return {
        primarySegment: "unknown",
        currentIntentSegment: segment,
        confidence,
        source: "ai",
      };
    }

    return {
      primarySegment: segment,
      currentIntentSegment: segment,
      confidence,
      source: "ai",
    };
  } catch (error) {
    log.warn("segment.ai_failed", {
      err: error instanceof Error ? error.message : "unknown",
    });
    return {
      primarySegment: "unknown",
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
