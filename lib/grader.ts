import type {
  BoundingBox,
  GradeResponsePayload,
  GradedQuestion,
  GradingSummary,
  StudentResponse,
  StudentResponseStatus,
  TeacherAnswer,
} from "@/lib/types";

const BASE_OPTIONS = ["A", "B", "C", "D"];

function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeOption(option: string | null | undefined): string | null {
  if (!option) return null;
  const cleaned = option.trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function clampBox(
  box: BoundingBox,
  fallbackRowIndex: number,
  totalQuestionsOnPage: number
): BoundingBox {
  let [rawYmin, rawXmin, rawYmax, rawXmax] = box;

  // Handle models that occasionally emit 0..1 normalized floats instead of 0..1000
  const maxAbs = Math.max(
    Math.abs(rawYmin),
    Math.abs(rawXmin),
    Math.abs(rawYmax),
    Math.abs(rawXmax)
  );
  if (maxAbs > 0 && maxAbs <= 1) {
    rawYmin *= 1000;
    rawXmin *= 1000;
    rawYmax *= 1000;
    rawXmax *= 1000;
  }

  const values = [rawYmin, rawXmin, rawYmax, rawXmax].map((v) =>
    Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.round(v))) : 0
  );
  let [ymin, xmin, ymax, xmax] = values;
  if (ymin > ymax) [ymin, ymax] = [ymax, ymin];
  if (xmin > xmax) [xmin, xmax] = [xmax, xmin];

  if (ymax <= ymin || xmax <= xmin) {
    const denom = Math.max(totalQuestionsOnPage, 1);
    const rowY = Math.round(140 + ((fallbackRowIndex + 0.5) / denom) * 760);
    return [rowY, 420, Math.min(980, rowY + 32), 780];
  }
  return [ymin, xmin, ymax, xmax];
}

export function deriveAvailableOptions(questions: GradedQuestion[]): string[] {
  const optionSet = new Set<string>(BASE_OPTIONS);
  for (const q of questions) {
    const correct = normalizeOption(q.correctOption);
    if (correct && correct.length <= 2) optionSet.add(correct);
    const selected = normalizeOption(q.selectedOption);
    if (selected && selected.length <= 2) optionSet.add(selected);
  }
  return Array.from(optionSet).sort((a, b) => a.localeCompare(b));
}

export function summarizeQuestions(questions: GradedQuestion[]): GradingSummary {
  let totalScore = 0;
  let maxScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  let ambiguousCount = 0;

  for (const q of questions) {
    maxScore += q.maxMarks;
    totalScore += q.marksAwarded;
    if (q.isCorrect) {
      correctCount += 1;
    } else if (q.status === "unanswered") {
      unansweredCount += 1;
    } else if (q.status === "ambiguous") {
      ambiguousCount += 1;
    } else {
      wrongCount += 1;
    }
  }

  const roundedTotal = roundScore(totalScore);
  const roundedMax = roundScore(maxScore);
  const percentage =
    roundedMax > 0 ? Math.round((roundedTotal / roundedMax) * 100) : 0;

  return {
    totalScore: roundedTotal,
    maxScore: roundedMax,
    percentage,
    correctCount,
    wrongCount,
    unansweredCount,
    ambiguousCount,
    totalQuestions: questions.length,
  };
}

function evaluateQuestion(
  correctOption: string,
  selectedOption: string | null,
  status: StudentResponseStatus,
  marksPerQuestion: number
): { isCorrect: boolean; marksAwarded: number; normalizedSelected: string | null } {
  const normalizedCorrect = normalizeOption(correctOption) ?? "";
  const normalizedSelected = normalizeOption(selectedOption);

  if (
    status === "ambiguous" ||
    status === "unanswered" ||
    !normalizedSelected ||
    !normalizedCorrect
  ) {
    return {
      isCorrect: false,
      marksAwarded: 0,
      normalizedSelected,
    };
  }

  const isCorrect = normalizedSelected === normalizedCorrect;
  return {
    isCorrect,
    marksAwarded: isCorrect ? roundScore(marksPerQuestion) : 0,
    normalizedSelected,
  };
}

export function gradeExam(
  teacherAnswers: TeacherAnswer[],
  studentResponses: StudentResponse[],
  marksPerQuestion: number,
  studentPageCount: number
): GradeResponsePayload {
  // Index teacher answers deterministically by questionNumber
  const teacherMap = new Map<number, TeacherAnswer>();
  for (const item of teacherAnswers) {
    if (!teacherMap.has(item.questionNumber)) {
      teacherMap.set(item.questionNumber, {
        ...item,
        correctOption: normalizeOption(item.correctOption) ?? "A",
      });
    }
  }

  // Index student responses by questionNumber
  const studentMap = new Map<number, StudentResponse>();
  for (const resp of studentResponses) {
    const existing = studentMap.get(resp.questionNumber);
    if (!existing) {
      studentMap.set(resp.questionNumber, resp);
    } else if (existing.status === "unanswered" && resp.status !== "unanswered") {
      studentMap.set(resp.questionNumber, resp);
    }
  }

  const sortedQuestions = Array.from(teacherMap.values()).sort(
    (a, b) => a.questionNumber - b.questionNumber
  );

  const maxPageIndex = Math.max(0, studentPageCount - 1);

  const gradedQuestions: GradedQuestion[] = sortedQuestions.map((keyItem, idx) => {
    const studentItem = studentMap.get(keyItem.questionNumber);
    const status: StudentResponseStatus = studentItem?.status ?? "unanswered";
    const rawPageIndex = studentItem?.pageIndex ?? 0;
    const pageIndex = Math.max(0, Math.min(maxPageIndex, rawPageIndex));

    const { isCorrect, marksAwarded, normalizedSelected } = evaluateQuestion(
      keyItem.correctOption,
      studentItem?.selectedOption ?? null,
      status,
      marksPerQuestion
    );

    return {
      questionNumber: keyItem.questionNumber,
      correctOption: keyItem.correctOption,
      teacherConfidence: keyItem.confidence,
      pageIndex,
      selectedOption: normalizedSelected,
      status,
      box_2d: clampBox(
        studentItem?.box_2d ?? [0, 0, 0, 0],
        idx,
        sortedQuestions.length
      ),
      isCorrect,
      marksAwarded,
      maxMarks: roundScore(marksPerQuestion),
      overridden: false,
    };
  });

  return {
    questions: gradedQuestions,
    summary: summarizeQuestions(gradedQuestions),
    marksPerQuestion: roundScore(marksPerQuestion),
    availableOptions: deriveAvailableOptions(gradedQuestions),
  };
}

export function recalculateGrading(
  questions: GradedQuestion[],
  marksPerQuestion: number
): { questions: GradedQuestion[]; summary: GradingSummary } {
  const updated = questions.map((q) => {
    const { isCorrect, marksAwarded, normalizedSelected } = evaluateQuestion(
      q.correctOption,
      q.selectedOption,
      q.status,
      marksPerQuestion
    );
    return {
      ...q,
      selectedOption: normalizedSelected,
      isCorrect,
      marksAwarded,
      maxMarks: roundScore(marksPerQuestion),
    };
  });

  return {
    questions: updated,
    summary: summarizeQuestions(updated),
  };
}
