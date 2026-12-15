import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Part, type Schema } from "@google/genai";
import { z } from "zod";
import { gradeExam } from "@/lib/grader";
import {
  GradeRequestSchema,
  StudentResponseSchema,
  TeacherAnswerSchema,
  type StudentResponse,
  type TeacherAnswer,
} from "@/lib/types";

type AiProvider = "groq" | "gemini";

const GEMINI_FALLBACK_CHAIN = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
] as const;

const GROQ_VISION_MODELS = ["qwen/qwen3.8-27b"] as const;
const GROQ_MAX_IMAGES_PER_REQUEST = 3;
const GROQ_CHAT_COMPLETIONS_URL =
  "https://api.groq.com/openai/v1/chat/completions";

const TeacherWithTextSchema = TeacherAnswerSchema.extend({
  markedText: z.string().nullable().optional(),
});

const TeacherExtractionSchema = z.object({
  answers: z.array(TeacherWithTextSchema),
});

const StudentWithTextSchema = StudentResponseSchema.extend({
  markedText: z.string().nullable().optional(),
});

const StudentExtractionSchema = z.object({
  responses: z.array(StudentWithTextSchema),
});

const GroqStudentNoCoordsItemSchema = z.object({
  pageIndex: z.number().int().min(0),
  questionNumber: z.number().int().positive(),
  markedText: z.string().nullable().optional(),
  selectedOption: z.string().nullable(),
  status: z.enum(["answered", "unanswered", "ambiguous"]),
});

const GroqStudentNoCoordsSchema = z.object({
  responses: z.array(GroqStudentNoCoordsItemSchema),
});

const GroqStudentWithCoordsItemSchema = GroqStudentNoCoordsItemSchema.extend({
  ymin: z.number(),
  xmin: z.number(),
  ymax: z.number(),
  xmax: z.number(),
});

const GroqStudentWithCoordsSchema = z.object({
  responses: z.array(GroqStudentWithCoordsItemSchema),
});

const geminiTeacherSchema: Schema = {
  type: Type.OBJECT,
  description: "Extracted answer key entries from the Teacher Answer Key.",
  properties: {
    answers: {
      type: Type.ARRAY,
      description: "Every numbered question and its marked correct option.",
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: {
            type: Type.INTEGER,
            description: "Exact printed 1-based question number on the sheet.",
          },
          markedText: {
            type: Type.STRING,
            nullable: true,
            description:
              "Short exact text printed beside the marked option (or null if only letters exist).",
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
              "high if the mark is clear; low if faint, smudged, or uncertain.",
          },
        },
        required: [
          "questionNumber",
          "markedText",
          "correctOption",
          "confidence",
        ],
      },
    },
  },
  required: ["answers"],
};

const geminiStudentSchema: Schema = {
  type: Type.OBJECT,
  description: "Extracted student responses and bounding boxes.",
  properties: {
    responses: {
      type: Type.ARRAY,
      description: "Every question row observed on the Student Answer Sheet.",
      items: {
        type: Type.OBJECT,
        properties: {
          pageIndex: {
            type: Type.INTEGER,
            description: "0-based page index where this question appears.",
          },
          questionNumber: {
            type: Type.INTEGER,
            description: "Exact printed 1-based question number on the sheet.",
          },
          markedText: {
            type: Type.STRING,
            nullable: true,
            description:
              "Short exact option text printed on the ticked line (or null if unanswered/ambiguous/letters-only).",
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
              "answered if exactly one option is marked; unanswered if no option is marked; ambiguous if multiple options are marked or overwritten.",
          },
          box_2d: {
            type: Type.ARRAY,
            description:
              "Normalized [ymin, xmin, ymax, xmax] bounding box (0..1000) enclosing the question number/header line on that page.",
            items: {
              type: Type.INTEGER,
            },
          },
        },
        required: [
          "pageIndex",
          "questionNumber",
          "markedText",
          "selectedOption",
          "status",
          "box_2d",
        ],
      },
    },
  },
  required: ["responses"],
};

const groqTeacherJsonSchema = {
  name: "snapgrade_teacher_key",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            questionNumber: { type: "integer" },
            markedText: { type: ["string", "null"] },
            correctOption: { type: "string" },
            confidence: { type: "string", enum: ["high", "low"] },
          },
          required: [
            "questionNumber",
            "markedText",
            "correctOption",
            "confidence",
          ],
        },
      },
    },
    required: ["answers"],
  },
};

const groqStudentNoCoordsJsonSchema = {
  name: "snapgrade_student_answers",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      responses: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            pageIndex: { type: "integer" },
            questionNumber: { type: "integer" },
            markedText: { type: ["string", "null"] },
            selectedOption: { type: ["string", "null"] },
            status: {
              type: "string",
              enum: ["answered", "unanswered", "ambiguous"],
            },
          },
          required: [
            "pageIndex",
            "questionNumber",
            "markedText",
            "selectedOption",
            "status",
          ],
        },
      },
    },
    required: ["responses"],
  },
};

const groqStudentWithCoordsJsonSchema = {
  name: "snapgrade_student_responses",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      responses: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            pageIndex: { type: "integer" },
            questionNumber: { type: "integer" },
            markedText: { type: ["string", "null"] },
            selectedOption: { type: ["string", "null"] },
            status: {
              type: "string",
              enum: ["answered", "unanswered", "ambiguous"],
            },
            ymin: { type: "integer" },
            xmin: { type: "integer" },
            ymax: { type: "integer" },
            xmax: { type: "integer" },
          },
          required: [
            "pageIndex",
            "questionNumber",
            "markedText",
            "selectedOption",
            "status",
            "ymin",
            "xmin",
            "ymax",
            "xmax",
          ],
        },
      },
    },
    required: ["responses"],
  },
};

const DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/;

function resolveProvider(): AiProvider {
  const raw = (process.env.AI_PROVIDER ?? "groq").trim().toLowerCase();
  if (raw === "gemini" || raw === "google") return "gemini";
  return "groq";
}

function validateAndNormalizeImageDataUrl(
  dataUrl: string,
  label: string
): { mimeType: string; data: string; normalizedUrl: string } {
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
    mimeType,
    data,
    normalizedUrl: `data:${mimeType};base64,${data}`,
  };
}

function buildGeminiParts(
  images: string[],
  roleLabel: string,
  pageOffset = 0
): Part[] {
  const parts: Part[] = [];
  images.forEach((img, index) => {
    const globalIndex = pageOffset + index;
    const { mimeType, data } = validateAndNormalizeImageDataUrl(
      img,
      `${roleLabel} page ${globalIndex + 1}`
    );
    parts.push({
      text: `${roleLabel} — Page ${globalIndex} (pageIndex=${globalIndex}):`,
    });
    parts.push({ inlineData: { mimeType, data } });
  });
  return parts;
}

type GroqContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

function buildGroqParts(
  images: string[],
  roleLabel: string,
  pageOffset = 0
): GroqContentPart[] {
  const parts: GroqContentPart[] = [];
  images.forEach((img, index) => {
    const globalIndex = pageOffset + index;
    const { normalizedUrl } = validateAndNormalizeImageDataUrl(
      img,
      `${roleLabel} page ${globalIndex + 1}`
    );
    parts.push({
      type: "text",
      text: `${roleLabel} — Page ${globalIndex} (pageIndex=${globalIndex}):`,
    });
    parts.push({
      type: "image_url",
      image_url: { url: normalizedUrl },
    });
  });
  return parts;
}

function buildTeacherPrompt(): string {
  return [
    "You are an expert optical mark recognition (OMR) reader inspecting ONLY a Teacher Answer Key.",
    "Pages may be uploaded in ANY or RANDOM order; always read the exact printed questionNumber on the sheet.",
    "Inspect every question one by one from top to bottom:",
    "1) Find the checkmark/tick (✓), circle, filled bubble, or underline.",
    "2) For a checkmark (✓), locate its bottom V-vertex (NOT its upward-slanting tail) to see which option line (A, B, C, D, or E) it marks.",
    "3) First read the short text printed on that marked option line into markedText (or null if only letters exist), then record its exact uppercase letter as correctOption.",
    "Return sorted ascending by questionNumber.",
  ].join(" ");
}

function buildStudentPrompt(
  expectedQuestionNumbers: number[],
  coordMode: "none" | "named" | "box2d",
  ocrHints?: string
): string {
  const lines = [
    "You are an expert optical mark recognition (OMR) reader inspecting ONLY a Student Answer Sheet.",
    `Extract an entry for EVERY expected question number: [${expectedQuestionNumbers.join(", ")}].`,
    "Pages may be uploaded in ANY or RANDOM order; always use the exact printed questionNumber and 0-based pageIndex label.",
    "For each question, carefully check all options (A, B, C, D, E):",
    "1) For a checkmark (✓), look at the bottom V-vertex (NOT the upward tail) to confirm which option line is marked.",
    "2) If 1 option is marked: copy the short option text on that line into markedText (or null if letters-only), set status='answered', and set selectedOption='A'..'E'.",
    "3) If NO option is marked: set markedText=null, status='unanswered', selectedOption=null.",
    "4) If multiple options are marked or overwritten: set markedText=null, status='ambiguous', selectedOption=null.",
  ];

  if (ocrHints && ocrHints.trim().length > 0) {
    lines.push(
      `OCR Option Reference (use this to verify which letter matches the text you see ticked on blurry photos):\n${ocrHints.trim()}`
    );
  }

  if (coordMode === "named") {
    lines.push(
      "Also output integer 0..1000 ymin, xmin, ymax, xmax bounding the question's numbered header line (e.g., '1. What is...')."
    );
  } else if (coordMode === "box2d") {
    lines.push(
      "Also output box_2d [ymin, xmin, ymax, xmax] (0..1000) bounding the question's numbered header line (e.g., '1. What is...')."
    );
  }

  lines.push("Return responses sorted ascending by questionNumber.");
  return lines.join(" ");
}

/**
 * Parses OCR hint lines ("P0 Q1: A=\"N m/kg\" | B=\"N m^2/kg^2\"") and
 * verifies/repairs rare VLM letter slips when markedText uniquely matches
 * a single option's printed text.
 */
function parseOcrHintsMap(
  ocrHints?: string
): Map<number, Record<string, string>> {
  const map = new Map<number, Record<string, string>>();
  if (!ocrHints) return map;

  for (const line of ocrHints.split("\n")) {
    const qMatch = /\bQ(\d+):\s*(.+)$/.exec(line.trim());
    if (!qMatch) continue;
    const qNum = Number(qMatch[1]);
    const opts: Record<string, string> = {};
    const optRe = /([A-E])="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = optRe.exec(qMatch[2])) !== null) {
      opts[m[1]] = m[2].toLowerCase().trim();
    }
    if (Object.keys(opts).length > 0) {
      map.set(qNum, opts);
    }
  }
  return map;
}

function reconcileOptionWithMarkedText(
  questionNumber: number,
  selectedOption: string | null,
  markedText: string | null | undefined,
  hintsMap: Map<number, Record<string, string>>
): string | null {
  if (!selectedOption || !markedText) return selectedOption;
  const qOpts = hintsMap.get(questionNumber);
  if (!qOpts) return selectedOption;

  const cleanMarked = markedText.toLowerCase().replace(/^[\(\[]?[a-e][\)\].:\s]+/i, "").trim();
  if (cleanMarked.length < 3) return selectedOption;

  const currentOptText = qOpts[selectedOption.trim().toUpperCase()];
  if (
    currentOptText &&
    (currentOptText.includes(cleanMarked) || cleanMarked.includes(currentOptText))
  ) {
    return selectedOption;
  }

  // Check if markedText uniquely matches another option's text
  const matchingLetters = Object.entries(qOpts)
    .filter(
      ([, optText]) =>
        optText.length >= 3 &&
        (optText.includes(cleanMarked) || cleanMarked.includes(optText))
    )
    .map(([letter]) => letter);

  if (matchingLetters.length === 1) {
    return matchingLetters[0];
  }
  return selectedOption;
}

function isRetryableModelError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes("output tokens per minute") ||
    msg.includes("reduce max_tokens")
  ) {
    return false;
  }
  return (
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("model_not_found") ||
    msg.includes("does not exist")
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function extractJsonText(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(withoutThink);
  return fencedMatch ? fencedMatch[1].trim() : withoutThink;
}

function getRetryDelayMs(err: unknown, attempt: number): number {
  const msg = err instanceof Error ? err.message : String(err);
  const match = /try again in\s+([0-9]+(?:\.[0-9]+)?)\s*(ms|s)/i.exec(msg);
  if (match) {
    const val = Number(match[1]);
    if (Number.isFinite(val)) {
      const ms = match[2].toLowerCase() === "s" ? val * 1000 : val;
      if (ms > 0 && ms <= 25000) {
        return Math.ceil(ms) + 300;
      }
    }
  }
  return 1000 + Math.floor(Math.random() * 500) * (attempt + 1);
}

async function callGeminiStructured<T>(
  apiKey: string,
  parts: Part[],
  responseSchema: Schema,
  zodSchema: z.ZodType<T>
): Promise<{ data: T; modelUsed: string }> {
  const ai = new GoogleGenAI({ apiKey });
  const customModel = process.env.GEMINI_MODEL?.trim();
  const models = customModel
    ? [customModel, ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== customModel)]
    : [...GEMINI_FALLBACK_CHAIN];

  let lastError: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema,
          },
        });

        if (!response.text) {
          throw new Error(`Empty response returned by ${model}`);
        }

        const parsed = JSON.parse(extractJsonText(response.text));
        const validated = zodSchema.safeParse(parsed);
        if (!validated.success) {
          throw new Error(
            `Invalid JSON structure from ${model}: ${validated.error.issues[0]?.message ?? "schema mismatch"}`
          );
        }

        return { data: validated.data, modelUsed: model };
      } catch (err) {
        lastError = err;
        if (!isRetryableModelError(err)) {
          throw err;
        }
        await sleep(400 + Math.floor(Math.random() * 500) * (attempt + 1));
      }
    }
  }

  throw lastError;
}

async function callGroqStructured<T>(
  apiKey: string,
  content: GroqContentPart[],
  jsonSchema: { name: string; strict: boolean; schema: Record<string, unknown> },
  zodSchema: z.ZodType<T>,
  maxCompletionTokens: number
): Promise<{ data: T; modelUsed: string }> {
  const customModel = process.env.GROQ_MODEL?.trim();
  const models = customModel
    ? [customModel, ...GROQ_VISION_MODELS.filter((m) => m !== customModel)]
    : [...GROQ_VISION_MODELS];

  let lastError: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const supportsReasoning = model.toLowerCase().includes("qwen");
      try {
        const requestBody: Record<string, unknown> = {
          model,
          temperature: 0,
          max_completion_tokens: maxCompletionTokens,
          messages: [{ role: "user", content }],
          response_format: {
            type: "json_schema",
            json_schema: jsonSchema,
          },
        };

        if (supportsReasoning) {
          requestBody.reasoning_effort = "none";
          requestBody.reasoning_format = "hidden";
        }

        let res = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(requestBody),
        });

        if (!res.ok && supportsReasoning && res.status === 400) {
          const errText = await res.text().catch(() => "");
          if (errText.toLowerCase().includes("reasoning")) {
            delete requestBody.reasoning_effort;
            delete requestBody.reasoning_format;
            res = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify(requestBody),
            });
          } else {
            throw new Error(`Groq API 400: ${errText}`);
          }
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(
            `Groq API ${res.status}: ${errText || res.statusText}`
          );
        }

        const json = (await res.json()) as {
          choices?: Array<{
            finish_reason?: string | null;
            message?: { content?: string | null };
          }>;
        };
        const choice = json.choices?.[0];
        const text = choice?.message?.content;
        if (!text) {
          throw new Error(`Empty response returned by ${model}`);
        }

        const cleanedText = extractJsonText(text);
        const isTruncated = choice?.finish_reason === "length";

        try {
          const parsed = JSON.parse(cleanedText);
          const validated = zodSchema.safeParse(parsed);
          if (!validated.success) {
            throw new Error(
              `Invalid JSON structure from ${model}: ${validated.error.issues[0]?.message ?? "schema mismatch"}`
            );
          }
          return { data: validated.data, modelUsed: model };
        } catch (parseErr) {
          if (isTruncated) {
            throw new Error(
              `Response from ${model} was truncated at ${maxCompletionTokens} tokens.`
            );
          }
          throw parseErr;
        }
      } catch (err) {
        lastError = err;
        console.error(
          `[SnapGrade] Groq ${model} attempt ${attempt + 1} failed:`,
          err
        );
        if (!isRetryableModelError(err)) {
          throw err;
        }
        await sleep(getRetryDelayMs(err, attempt));
      }
    }
  }

  throw lastError;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function extractWithGemini(
  apiKey: string,
  teacherImages: string[],
  studentImages: string[],
  ocrHints?: string
): Promise<{
  answers: TeacherAnswer[];
  responses: StudentResponse[];
  modelUsed: string;
}> {
  const hintsMap = parseOcrHintsMap(ocrHints);

  const teacherResult = await callGeminiStructured(
    apiKey,
    [
      { text: buildTeacherPrompt() },
      ...buildGeminiParts(teacherImages, "Teacher Answer Key"),
    ],
    geminiTeacherSchema,
    TeacherExtractionSchema
  );

  if (teacherResult.data.answers.length === 0) {
    throw new Error("NO_TEACHER_ANSWERS");
  }

  const normalizedTeacherAnswers: TeacherAnswer[] =
    teacherResult.data.answers.map((a) => ({
      questionNumber: a.questionNumber,
      correctOption:
        reconcileOptionWithMarkedText(
          a.questionNumber,
          a.correctOption,
          a.markedText,
          hintsMap
        ) ?? a.correctOption,
      confidence: a.confidence,
    }));

  const expectedNumbers = Array.from(
    new Set(normalizedTeacherAnswers.map((a) => a.questionNumber))
  ).sort((a, b) => a - b);

  const studentResult = await callGeminiStructured(
    apiKey,
    [
      { text: buildStudentPrompt(expectedNumbers, "box2d", ocrHints) },
      ...buildGeminiParts(studentImages, "Student Answer Sheet"),
    ],
    geminiStudentSchema,
    StudentExtractionSchema
  );

  const normalizedStudentResponses: StudentResponse[] =
    studentResult.data.responses.map((r) => ({
      pageIndex: r.pageIndex,
      questionNumber: r.questionNumber,
      selectedOption:
        r.status === "answered"
          ? reconcileOptionWithMarkedText(
              r.questionNumber,
              r.selectedOption,
              r.markedText,
              hintsMap
            )
          : r.selectedOption,
      status: r.status,
      box_2d: r.box_2d,
    }));

  return {
    answers: normalizedTeacherAnswers,
    responses: normalizedStudentResponses,
    modelUsed: studentResult.modelUsed,
  };
}

async function extractWithGroq(
  apiKey: string,
  teacherImages: string[],
  studentImages: string[],
  hasOcrAnchors: boolean,
  ocrHints?: string
): Promise<{
  answers: TeacherAnswer[];
  responses: StudentResponse[];
  modelUsed: string;
}> {
  const hintsMap = parseOcrHintsMap(ocrHints);

  // Call 1: Teacher Answer Key ONLY
  const teacherBatches = chunkArray(teacherImages, GROQ_MAX_IMAGES_PER_REQUEST);
  const allTeacherAnswers: TeacherAnswer[] = [];
  let modelUsed = "";

  for (let b = 0; b < teacherBatches.length; b++) {
    const offset = b * GROQ_MAX_IMAGES_PER_REQUEST;
    const batchResult = await callGroqStructured(
      apiKey,
      [
        { type: "text", text: buildTeacherPrompt() },
        ...buildGroqParts(teacherBatches[b], "Teacher Answer Key", offset),
      ],
      groqTeacherJsonSchema,
      TeacherExtractionSchema,
      320
    );
    modelUsed = batchResult.modelUsed;
    for (const a of batchResult.data.answers) {
      allTeacherAnswers.push({
        questionNumber: a.questionNumber,
        correctOption:
          reconcileOptionWithMarkedText(
            a.questionNumber,
            a.correctOption,
            a.markedText,
            hintsMap
          ) ?? a.correctOption,
        confidence: a.confidence,
      });
    }
  }

  if (allTeacherAnswers.length === 0) {
    throw new Error("NO_TEACHER_ANSWERS");
  }

  const expectedNumbers = Array.from(
    new Set(allTeacherAnswers.map((a) => a.questionNumber))
  ).sort((a, b) => a - b);

  // Call 2: Student Answer Sheet ONLY
  const studentBatches = chunkArray(studentImages, GROQ_MAX_IMAGES_PER_REQUEST);
  const allStudentResponses: StudentResponse[] = [];

  for (let b = 0; b < studentBatches.length; b++) {
    const offset = b * GROQ_MAX_IMAGES_PER_REQUEST;

    if (hasOcrAnchors) {
      const maxTokens = Math.min(
        560,
        Math.max(
          300,
          Math.ceil(expectedNumbers.length / studentBatches.length) * 32 + 80
        )
      );
      const batchResult = await callGroqStructured(
        apiKey,
        [
          {
            type: "text",
            text: buildStudentPrompt(expectedNumbers, "none", ocrHints),
          },
          ...buildGroqParts(studentBatches[b], "Student Answer Sheet", offset),
        ],
        groqStudentNoCoordsJsonSchema,
        GroqStudentNoCoordsSchema,
        maxTokens
      );
      modelUsed = batchResult.modelUsed;

      for (const item of batchResult.data.responses) {
        const validPageIndex =
          item.pageIndex >= offset &&
          item.pageIndex < offset + studentBatches[b].length
            ? item.pageIndex
            : offset +
              Math.max(
                0,
                Math.min(studentBatches[b].length - 1, item.pageIndex)
              );

        allStudentResponses.push({
          pageIndex: validPageIndex,
          questionNumber: item.questionNumber,
          selectedOption:
            item.status === "answered"
              ? reconcileOptionWithMarkedText(
                  item.questionNumber,
                  item.selectedOption,
                  item.markedText,
                  hintsMap
                )
              : item.selectedOption,
          status: item.status,
          box_2d: [0, 0, 0, 0],
        });
      }
    } else {
      const maxTokens = Math.min(
        660,
        Math.max(
          420,
          Math.ceil(expectedNumbers.length / studentBatches.length) * 44 + 80
        )
      );
      const batchResult = await callGroqStructured(
        apiKey,
        [
          {
            type: "text",
            text: buildStudentPrompt(expectedNumbers, "named", ocrHints),
          },
          ...buildGroqParts(studentBatches[b], "Student Answer Sheet", offset),
        ],
        groqStudentWithCoordsJsonSchema,
        GroqStudentWithCoordsSchema,
        maxTokens
      );
      modelUsed = batchResult.modelUsed;

      for (const item of batchResult.data.responses) {
        const validPageIndex =
          item.pageIndex >= offset &&
          item.pageIndex < offset + studentBatches[b].length
            ? item.pageIndex
            : offset +
              Math.max(
                0,
                Math.min(studentBatches[b].length - 1, item.pageIndex)
              );

        allStudentResponses.push({
          pageIndex: validPageIndex,
          questionNumber: item.questionNumber,
          selectedOption:
            item.status === "answered"
              ? reconcileOptionWithMarkedText(
                  item.questionNumber,
                  item.selectedOption,
                  item.markedText,
                  hintsMap
                )
              : item.selectedOption,
          status: item.status,
          box_2d: [item.ymin, item.xmin, item.ymax, item.xmax],
        });
      }
    }
  }

  return {
    answers: allTeacherAnswers,
    responses: allStudentResponses,
    modelUsed,
  };
}

function getErrorStatusAndMessage(
  err: unknown,
  provider: AiProvider
): {
  status: number;
  code: string;
  message: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const providerName = provider === "groq" ? "Groq" : "Gemini";

  if (rawMessage === "NO_TEACHER_ANSWERS") {
    return {
      status: 422,
      code: "NO_TEACHER_ANSWERS",
      message:
        "No MCQ answer key entries could be detected on the Teacher Answer Key. Ensure the image is clear and legible.",
    };
  }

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
      message: `${providerName} vision servers are temporarily busy. Please retry in a few seconds.`,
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
      message: `${providerName} API rate limit reached (429). Please wait ~20 seconds and try again.`,
    };
  }

  if (
    lower.includes("api key") ||
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("incorrect api key") ||
    lower.includes("invalid_api_key") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthenticated")
  ) {
    const keyHint =
      provider === "groq" ? "GROQ_API_KEY" : "GEMINI_API_KEY";
    return {
      status: 401,
      code: "INVALID_API_KEY",
      message: `${providerName} API authentication failed. Verify that ${keyHint} in .env.local is valid.`,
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
  const provider = resolveProvider();

  try {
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

    const {
      teacherImages,
      studentImages,
      marksPerQuestion,
      hasOcrAnchors,
      ocrHints,
    } = parsedRequest.data;

    let answers: TeacherAnswer[];
    let responses: StudentResponse[];
    let modelUsed: string;

    if (provider === "groq") {
      const groqKey = process.env.GROQ_API_KEY?.trim();
      if (!groqKey) {
        return NextResponse.json(
          {
            code: "MISSING_API_KEY",
            error:
              "GROQ_API_KEY is not configured for AI_PROVIDER=groq. Add GROQ_API_KEY=gsk_... to .env.local and restart the dev server.",
          },
          { status: 500 }
        );
      }
      ({ answers, responses, modelUsed } = await extractWithGroq(
        groqKey,
        teacherImages,
        studentImages,
        Boolean(hasOcrAnchors),
        ocrHints
      ));
    } else {
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      if (!geminiKey) {
        return NextResponse.json(
          {
            code: "MISSING_API_KEY",
            error:
              "GEMINI_API_KEY is not configured for AI_PROVIDER=gemini. Add GEMINI_API_KEY to .env.local or set AI_PROVIDER=groq.",
          },
          { status: 500 }
        );
      }
      ({ answers, responses, modelUsed } = await extractWithGemini(
        geminiKey,
        teacherImages,
        studentImages,
        ocrHints
      ));
    }

    const gradedPayload = gradeExam(
      answers,
      responses,
      marksPerQuestion,
      studentImages.length
    );

    return NextResponse.json(
      { ...gradedPayload, providerUsed: provider, modelUsed },
      { status: 200 }
    );
  } catch (error) {
    const mapped = getErrorStatusAndMessage(error, provider);
    return NextResponse.json(
      { code: mapped.code, error: mapped.message },
      { status: mapped.status }
    );
  }
}
