import { z } from "zod";

export const AnswerConfidenceSchema = z.enum(["high", "low"]);
export type AnswerConfidence = z.infer<typeof AnswerConfidenceSchema>;

export const StudentResponseStatusSchema = z.enum([
  "answered",
  "unanswered",
  "ambiguous",
]);
export type StudentResponseStatus = z.infer<typeof StudentResponseStatusSchema>;

export const BoundingBoxSchema = z.tuple([
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;

export const TeacherAnswerSchema = z.object({
  questionNumber: z.number().int().positive(),
  correctOption: z.string().min(1),
  confidence: AnswerConfidenceSchema,
});
export type TeacherAnswer = z.infer<typeof TeacherAnswerSchema>;

export const StudentResponseSchema = z.object({
  pageIndex: z.number().int().min(0),
  questionNumber: z.number().int().positive(),
  selectedOption: z.string().nullable(),
  status: StudentResponseStatusSchema,
  box_2d: BoundingBoxSchema,
});
export type StudentResponse = z.infer<typeof StudentResponseSchema>;

export const GradeRequestSchema = z.object({
  teacherImages: z
    .array(z.string().min(1))
    .min(1, "Please upload at least one Teacher Answer Key page.")
    .max(10, "Teacher Answer Key supports up to 10 pages."),
  studentImages: z
    .array(z.string().min(1))
    .min(1, "Please upload at least one Student Answer Sheet page.")
    .max(10, "Student Answer Sheet supports up to 10 pages."),
  marksPerQuestion: z
    .number()
    .finite()
    .positive("Marks per question must be greater than 0.")
    .max(100, "Marks per question cannot exceed 100."),
  hasOcrAnchors: z.boolean().optional(),
  ocrHints: z.string().max(6000).optional(),
  expectedQuestions: z.array(z.number().int().positive()).max(200).optional(),
  teacherOcrHints: z.string().max(6000).optional(),
});
export type GradeRequest = z.infer<typeof GradeRequestSchema>;

export interface GradedQuestion {
  questionNumber: number;
  correctOption: string;
  teacherConfidence: AnswerConfidence;
  pageIndex: number;
  selectedOption: string | null;
  status: StudentResponseStatus;
  box_2d: BoundingBox;
  isCorrect: boolean;
  marksAwarded: number;
  maxMarks: number;
  overridden?: boolean;
  anchored?: boolean;
}

export interface GradingSummary {
  totalScore: number;
  maxScore: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  ambiguousCount: number;
  totalQuestions: number;
}

export interface GradeResponsePayload {
  questions: GradedQuestion[];
  summary: GradingSummary;
  marksPerQuestion: number;
  availableOptions: string[];
}
