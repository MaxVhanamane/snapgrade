import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Part, type Schema } from "@google/genai";
import { z } from "zod";
import { gradeExam } from "@/lib/grader";
import {
  GradeRequestSchema,
  StudentResponseSchema,
  TeacherAnswerSchema,
} from "@/lib/types";

// Primary model + automatic fallbacks if a model hits temporary 503 high demand
const MODEL_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
] as const;

const CombinedExtractionSchema = z.object({
  answers: z.array(TeacherAnswerSchema),
  responses: z.array(StudentResponseSchema),
});

const combinedResponseSchema: Schema = {
  type: Type.OBJECT,
  description:
    "Extracted teacher answer key entries and student MCQ responses.",
  properties: {
    answers: {
      type: Type.ARRAY,
      description: "List of question numbers and their marked correct option.",
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: {
            type: Type.INTEGER,
            description: "1-based question number as printed on the sheet.",
          },
          correctOption: {
            type: Type.STRING,
            description:
              "Uppercase single option letter marked as correct (e.g. A, B, C, D, or E).",
          },
          confidence: {
            type: Type.STRING,
            enum: ["high", "low"],
            description:
              "high if the tick, circle, or mark is clear; low if faint or uncertain.",
          },
        },
        required: ["questionNumber", "correctOption", "confidence"],
      },
    },
    responses: {
      type: Type.ARRAY,
      description: "Every question row observed across the student sheet pages.",
      items: {
        type: Type.OBJECT,
        properties: {
          pageIndex: {
            type: Type.INTEGER,
            description: "0-based page index corresponding to the labeled page.",
          },
          questionNumber: {
            type: Type.INTEGER,
            description: "1-based question number as printed on the sheet.",
          },
          selectedOption: {
            type: Type.STRING,
            nullable: true,
            description:
              "Uppercase option letter marked by the student (e.g. A, B, C, D), or null if unanswered or ambiguous.",
          },
          status: {
            type: Type.STRING,
            enum: ["answered", "unanswered", "ambiguous"],
            description:
              "answered if exactly one option is marked; unanswered if no option is marked; ambiguous if multiple options are marked, crossed out, or overwritten.",
          },
          box_2d: {
            type: Type.ARRAY,
            description:
              "Normalized [ymin, xmin, ymax, xmax] bounding box (0 to 1000) tightly enclosing the student's marked option on that page, or the question row if unanswered.",
            items: {
              type: Type.INTEGER,
            },
          },
        },
        required: [
          "pageIndex",
          "questionNumber",
          "selectedOption",
          "status",
          "box_2d",
        ],
      },
    },
  },
  required: ["answers", "responses"],
};

const DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/;

function parseImageDataUrl(dataUrl: string, label: string): Part {
  const trimmed = dataUrl.trim();
  const match = DATA_URL_RE.exec(trimmed);
  if (!match) {
    throw new Error(
      `INVALID_IMAGE:${label} contains an unsupported or malformed image format. Only PNG, JPEG, and WEBP data URLs are supported.`
    );
  }
  const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const data = match[2];
  if (data.length < 16) {
    throw new Error(`INVALID_IMAGE:${label} appears to be empty or corrupted.`);
  }
  return {
    inlineData: {
      mimeType,
      data,
    },
  };
}

function buildLabeledImageParts(
  images: string[],
  roleLabel: string
): Part[] {
  const parts: Part[] = [];
  images.forEach((img, index) => {
    parts.push({ text: `${roleLabel} — Page ${index} (pageIndex=${index}):` });
    parts.push(parseImageDataUrl(img, `${roleLabel} page ${index + 1}`));
  });
  return parts;
}

function isTransientCapacityError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("429") ||
    msg.includes("resource_exhausted")
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function generateWithFallback(
  ai: GoogleGenAI,
  parts: Part[]
): Promise<{ text: string; modelUsed: string }> {
  let lastError: unknown;

  for (const model of MODEL_FALLBACK_CHAIN) {
    // Up to 2 attempts per model with short jittered backoff
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema: combinedResponseSchema,
          },
        });

        if (!response.text) {
          throw new Error(`Empty response returned by ${model}`);
        }

        return { text: response.text, modelUsed: model };
      } catch (err) {
        lastError = err;
        if (!isTransientCapacityError(err)) {
          throw err; // Auth, bad image, or schema errors should fail immediately
        }
        const jitterMs = 400 + Math.floor(Math.random() * 500) * (attempt + 1);
        await sleep(jitterMs);
      }
    }
  }

  throw lastError;
}

function getErrorStatusAndMessage(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);

  if (rawMessage.startsWith("INVALID_IMAGE:")) {
    return {
      status: 400,
      code: "INVALID_IMAGE",
      message: rawMessage.replace("INVALID_IMAGE:", ""),
    };
  }

  const lower = rawMessage.toLowerCase();
  if (
    lower.includes("503") ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded")
  ) {
    return {
      status: 503,
      code: "MODEL_OVERLOADED",
      message:
        "Gemini vision servers are temporarily busy across fallback models. Please retry in a few seconds.",
    };
  }

  if (
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("quota")
  ) {
    return {
      status: 429,
      code: "RATE_LIMIT",
      message:
        "Gemini API rate limit reached (429). Please wait a few seconds and try again.",
    };
  }

  if (
    lower.includes("api key") ||
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthenticated")
  ) {
    return {
      status: 401,
      code: "INVALID_API_KEY",
      message:
        "Gemini API authentication failed. Verify that GEMINI_API_KEY in .env.local is valid.",
    };
  }

  return {
    status: 500,
    code: "GRADING_FAILED",
    message:
      rawMessage || "An unexpected error occurred while grading the sheets.",
  };
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          code: "MISSING_API_KEY",
          error:
            "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY to your .env.local file and restart the dev server.",
        },
        { status: 500 }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        { code: "INVALID_JSON", error: "Request body must be valid JSON." },
        { status: 400 }
      );
    }

    const parsedRequest = GradeRequestSchema.safeParse(rawBody);
    if (!parsedRequest.success) {
      return NextResponse.json(
        {
          code: "VALIDATION_ERROR",
          error:
            parsedRequest.error.issues[0]?.message ??
            "Invalid grading request payload.",
          issues: parsedRequest.error.issues,
        },
        { status: 400 }
      );
    }

    const { teacherImages, studentImages, marksPerQuestion } =
      parsedRequest.data;

    const teacherParts = buildLabeledImageParts(
      teacherImages,
      "Teacher Answer Key"
    );
    const studentParts = buildLabeledImageParts(
      studentImages,
      "Student Answer Sheet"
    );

    const combinedPrompt = [
      "You are an expert optical mark recognition (OMR) reader grading a multiple-choice exam.",
      "You are given two sets of images: (1) Teacher Answer Key page(s), and (2) Student Answer Sheet page(s).",
      "CRITICAL PAGE-ORDER RULE: Pages in either set may be uploaded in ANY or RANDOM order (for example, questions 11–20 on Page 0 and questions 1–10 on Page 1), and Teacher Key pages may be in a different order than Student Sheet pages. NEVER assume sequential numbering across pages. Always read the exact printed question number shown on each page for questionNumber.",
      "TASK 1 — TEACHER ANSWER KEY ('answers'):",
      "Inspect all Teacher Answer Key page(s). For every numbered question, read its exact printed questionNumber and identify whichever option (A, B, C, D, or E) has a tick, checkmark, circle, filled bubble, underline, or highlight indicating the correct answer. Return all detected answers sorted in ascending questionNumber order (e.g., 1 to 20).",
      "TASK 2 — STUDENT ANSWER SHEET ('responses'):",
      "Inspect all Student Answer Sheet page(s) for every question found in the Teacher Answer Key:",
      "1) Set pageIndex to the exact 0-based page index within the Student Answer Sheet images where that printed questionNumber actually appears (e.g., if Q1–Q10 are on Student Page 1, their pageIndex is 1).",
      "2) Set questionNumber to the exact printed question number on the student sheet.",
      "3) Identify whichever option (A, B, C, D, E) the student marked with a tick, checkmark, circle, or filled bubble.",
      "4) If exactly one option is marked, set status to 'answered' and selectedOption to that uppercase letter.",
      "5) If no option is marked, set status to 'unanswered' and selectedOption to null.",
      "6) If multiple options are marked, crossed out, or overwritten so intent is unclear, set status to 'ambiguous' and selectedOption to null.",
      "7) Set box_2d to [ymin, xmin, ymax, xmax] in normalized 0..1000 coordinates tightly around the student's marked option box/letter on that pageIndex (or around the option choices on the question row if unanswered/ambiguous).",
      "8) Return responses sorted in ascending questionNumber order.",
    ].join(" ");

    const ai = new GoogleGenAI({ apiKey });
    const { text: rawJsonText, modelUsed } = await generateWithFallback(ai, [
      { text: combinedPrompt },
      ...teacherParts,
      ...studentParts,
    ]);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawJsonText);
    } catch {
      return NextResponse.json(
        {
          code: "INVALID_MODEL_JSON",
          error: "Could not parse structured JSON from Gemini vision response.",
        },
        { status: 502 }
      );
    }

    const validated = CombinedExtractionSchema.safeParse(parsedJson);
    if (!validated.success || validated.data.answers.length === 0) {
      return NextResponse.json(
        {
          code: "NO_TEACHER_ANSWERS",
          error:
            "Could not extract valid MCQ entries from the uploaded sheets. Ensure both images are clear and legible.",
        },
        { status: 422 }
      );
    }

    const gradedPayload = gradeExam(
      validated.data.answers,
      validated.data.responses,
      marksPerQuestion,
      studentImages.length
    );

    return NextResponse.json({ ...gradedPayload, modelUsed }, { status: 200 });
  } catch (error) {
    const mapped = getErrorStatusAndMessage(error);
    return NextResponse.json(
      { code: mapped.code, error: mapped.message },
      { status: mapped.status }
    );
  }
}
