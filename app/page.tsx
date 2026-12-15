"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCheck,
  Download,
  FileDown,
  Loader2,
  RotateCcw,
  Sparkles,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import {
  AnnotatedSheetCanvas,
  type AnnotatedSheetCanvasHandle,
} from "@/components/AnnotatedSheetCanvas";
import { BreakdownPanel } from "@/components/BreakdownPanel";
import { ImagePreviewDialog } from "@/components/ImagePreviewDialog";
import {
  SheetUploadCard,
  type UploadedSheetState,
} from "@/components/SheetUploadCard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { generateDemoSheets } from "@/lib/demo-sheets";
import { recalculateGrading } from "@/lib/grader";
import {
  extractSheetAnchorsClient,
  formatAnchorsForPrompt,
  snapQuestionsToAnchors,
  type QuestionAnchor,
} from "@/lib/ocr-anchors";
import {
  convertFileToPngDataUrls,
  isPdfFile,
  isSupportedUpload,
} from "@/lib/pdf";
import type { GradeResponsePayload } from "@/lib/types";
import { cn } from "cn";

type GradeStage =
  | "idle"
  | "converting"
  | "reading-key"
  | "grading-student";

const MAX_PAGES_PER_SIDE = 10;

const STAGE_LABEL: Record<GradeStage, string> = {
  idle: "Grade Student Sheet",
  converting: "Converting Files...",
  "reading-key": "Reading Teacher Key...",
  "grading-student": "Grading Student Sheet...",
};

interface FullscreenState {
  open: boolean;
  title: string;
  images: string[];
  pageLabels?: string[];
  initialIndex: number;
}

export default function HomePage() {
  const [teacherSheet, setTeacherSheet] = useState<UploadedSheetState | null>(
    null
  );
  const [studentSheet, setStudentSheet] = useState<UploadedSheetState | null>(
    null
  );
  const [convertingRole, setConvertingRole] = useState<
    "teacher" | "student" | null
  >(null);
  const [marksPerQuestionInput, setMarksPerQuestionInput] =
    useState<string>("1");
  const [stage, setStage] = useState<GradeStage>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<GradeResponsePayload | null>(null);
  const [studentAnchors, setStudentAnchors] = useState<QuestionAnchor[]>([]);
  const [activeQuestionNumber, setActiveQuestionNumber] = useState<
    number | null
  >(null);
  const [mobileTab, setMobileTab] = useState<"sheet" | "breakdown">("sheet");
  const [fullscreen, setFullscreen] = useState<FullscreenState>({
    open: false,
    title: "",
    images: [],
    initialIndex: 0,
  });

  const canvasRef = useRef<AnnotatedSheetCanvasHandle>(null);
  const stageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const parsedMarks = Number(marksPerQuestionInput);
  const validMarks =
    Number.isFinite(parsedMarks) && parsedMarks > 0 && parsedMarks <= 100
      ? parsedMarks
      : 1;

  useEffect(() => {
    return () => {
      if (stageTimerRef.current) {
        clearTimeout(stageTimerRef.current);
      }
    };
  }, []);

  const handleFilesSelected = useCallback(
    async (
      role: "teacher" | "student",
      files: File[],
      mode: "replace" | "append"
    ) => {
      const unsupported = files.find((f) => !isSupportedUpload(f));
      if (unsupported) {
        const msg = `Unsupported file "${unsupported.name}". Please upload PNG, JPG, WEBP images or PDF documents.`;
        setErrorMessage(msg);
        toast.error(msg);
        return;
      }

      const currentSheet = role === "teacher" ? teacherSheet : studentSheet;
      const existingImages = mode === "append" && currentSheet ? currentSheet.images : [];
      const existingLabels =
        mode === "append" && currentSheet ? currentSheet.pageLabels : [];

      if (existingImages.length >= MAX_PAGES_PER_SIDE) {
        toast.error(`Maximum of ${MAX_PAGES_PER_SIDE} pages reached.`);
        return;
      }

      setErrorMessage(null);
      setConvertingRole(role);
      if (files.some(isPdfFile)) {
        setStage("converting");
      }

      try {
        const addedImages: string[] = [];
        const addedLabels: string[] = [];
        let hasPdf = mode === "append" && Boolean(currentSheet?.isPdf);

        for (const file of files) {
          const pages = await convertFileToPngDataUrls(file);
          if (isPdfFile(file)) hasPdf = true;
          pages.forEach((dataUrl, idx) => {
            if (existingImages.length + addedImages.length < MAX_PAGES_PER_SIDE) {
              addedImages.push(dataUrl);
              addedLabels.push(
                pages.length > 1
                  ? `${file.name} (p.${idx + 1})`
                  : file.name
              );
            }
          });
        }

        if (addedImages.length === 0) {
          toast.error(`Maximum of ${MAX_PAGES_PER_SIDE} pages reached.`);
          return;
        }

        const totalPages = existingImages.length + addedImages.length;
        const combinedImages = [...existingImages, ...addedImages];
        const combinedLabels = [...existingLabels, ...addedLabels];
        const displayName =
          files.length === 1 && existingImages.length === 0
            ? files[0].name
            : `${totalPages} pages selected`;

        const nextSheet: UploadedSheetState = {
          images: combinedImages,
          pageLabels: combinedLabels,
          fileName: displayName,
          isPdf: hasPdf,
        };

        if (role === "teacher") {
          setTeacherSheet(nextSheet);
        } else {
          setStudentSheet(nextSheet);
          setStudentAnchors([]);
        }
        setResult(null);
        setActiveQuestionNumber(null);

        if (
          existingImages.length + files.length > MAX_PAGES_PER_SIDE &&
          totalPages === MAX_PAGES_PER_SIDE
        ) {
          toast.warning(
            `Loaded first ${MAX_PAGES_PER_SIDE} pages (maximum per sheet).`
          );
        } else {
          toast.success(
            `Loaded ${addedImages.length} ${addedImages.length === 1 ? "page" : "pages"} (${totalPages} total).`
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to process uploaded files.";
        setErrorMessage(msg);
        toast.error(msg);
      } finally {
        setConvertingRole(null);
        setStage("idle");
      }
    },
    [teacherSheet, studentSheet]
  );

  const handleRemovePage = useCallback(
    (role: "teacher" | "student", pageIndex: number) => {
      const current = role === "teacher" ? teacherSheet : studentSheet;
      if (!current) return;

      const nextImages = current.images.filter((_, i) => i !== pageIndex);
      const nextLabels = current.pageLabels.filter((_, i) => i !== pageIndex);
      const nextSheet: UploadedSheetState | null =
        nextImages.length > 0
          ? {
              ...current,
              images: nextImages,
              pageLabels: nextLabels,
              fileName:
                nextImages.length === 1
                  ? nextLabels[0] ?? "1 page"
                  : `${nextImages.length} pages selected`,
            }
          : null;

      if (role === "teacher") {
        setTeacherSheet(nextSheet);
      } else {
        setStudentSheet(nextSheet);
        setStudentAnchors([]);
      }
      setResult(null);
      setActiveQuestionNumber(null);
    },
    [teacherSheet, studentSheet]
  );

  const handleLoadDemoSheets = () => {
    setErrorMessage(null);
    const demo = generateDemoSheets();
    setTeacherSheet({
      images: demo.teacherImages,
      pageLabels: [demo.teacherName],
      fileName: demo.teacherName,
      isPdf: false,
    });
    setStudentSheet({
      images: demo.studentImages,
      pageLabels: [demo.studentName],
      fileName: demo.studentName,
      isPdf: false,
    });
    setStudentAnchors([]);
    setResult(null);
    setActiveQuestionNumber(null);
    toast.success("Sample teacher key and student sheet loaded.");
  };

  const handleMarksChange = (raw: string) => {
    setMarksPerQuestionInput(raw);
    const next = Number(raw);
    if (result && Number.isFinite(next) && next > 0 && next <= 100) {
      const recalculated = recalculateGrading(result.questions, next);
      setResult({
        ...result,
        questions: recalculated.questions,
        summary: recalculated.summary,
        marksPerQuestion: next,
      });
    }
  };

  const handleGrade = async () => {
    if (!teacherSheet || !studentSheet) {
      const msg =
        "Upload both the Teacher Answer Key and Student Answer Sheet first.";
      setErrorMessage(msg);
      toast.error(msg);
      return;
    }

    if (!Number.isFinite(parsedMarks) || parsedMarks <= 0 || parsedMarks > 100) {
      const msg = "Marks / Q must be a positive number up to 100.";
      setErrorMessage(msg);
      toast.error(msg);
      return;
    }

    setErrorMessage(null);
    setStage("reading-key");
    if (stageTimerRef.current) clearTimeout(stageTimerRef.current);
    stageTimerRef.current = setTimeout(() => {
      setStage((current) =>
        current === "reading-key" ? "grading-student" : current
      );
    }, 1800);

    try {
      let teacherAnchors: QuestionAnchor[] = [];
      let anchors: QuestionAnchor[] = [];
      try {
        const extracted = await extractSheetAnchorsClient(
          teacherSheet.images,
          studentSheet.images
        );
        teacherAnchors = extracted.teacherAnchors;
        anchors = extracted.studentAnchors;
      } catch (ocrErr) {
        console.warn("[SnapGrade] Client OCR anchor extraction skipped:", ocrErr);
      }
      setStudentAnchors(anchors);

      const expectedQuestions = Array.from(
        new Set(teacherAnchors.map((a) => a.questionNumber))
      ).sort((a, b) => a - b);
      const teacherOcrHints = formatAnchorsForPrompt(teacherAnchors);
      const ocrHints = formatAnchorsForPrompt(anchors);

      const response = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teacherImages: teacherSheet.images,
          studentImages: studentSheet.images,
          marksPerQuestion: validMarks,
          hasOcrAnchors: anchors.length >= 2,
          ocrHints: ocrHints || undefined,
          expectedQuestions:
            expectedQuestions.length > 0 ? expectedQuestions : undefined,
          teacherOcrHints: teacherOcrHints || undefined,
        }),
      });

      const rawText = await response.text();
      let data: unknown = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        data = null;
      }

      const errorField =
        data && typeof data === "object" && "error" in data
          ? (data as { error?: unknown }).error
          : null;

      if (!response.ok || !data || typeof data !== "object") {
        const msg =
          typeof errorField === "string"
            ? errorField
            : response.status === 413
              ? "Uploaded images are too large. Try fewer pages or smaller photos."
              : `Grading failed (HTTP ${response.status}). Please retry.`;
        setErrorMessage(msg);
        toast.error(msg);
        return;
      }

      const typedData = data as GradeResponsePayload & {
        providerUsed?: string;
        modelUsed?: string;
      };
      const snappedQuestions =
        anchors.length > 0
          ? snapQuestionsToAnchors(typedData.questions, anchors)
          : typedData.questions;
      setResult({
        ...typedData,
        questions: snappedQuestions,
      });
      setActiveQuestionNumber(null);
      setMobileTab("sheet");
      const viaLabel =
        typedData.providerUsed && typedData.modelUsed
          ? ` (${typedData.providerUsed}: ${typedData.modelUsed})`
          : "";
      toast.success(
        `Graded ${typedData.summary.totalQuestions} questions: ${typedData.summary.totalScore} / ${typedData.summary.maxScore}${viaLabel}`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Network error while contacting grading server.";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      if (stageTimerRef.current) {
        clearTimeout(stageTimerRef.current);
        stageTimerRef.current = null;
      }
      setStage("idle");
    }
  };

  const handleOverrideOption = (
    questionNumber: number,
    option: string | null
  ) => {
    if (!result) return;
    const nextQuestions = result.questions.map((q) => {
      if (q.questionNumber !== questionNumber) return q;
      return {
        ...q,
        selectedOption: option,
        status: option ? ("answered" as const) : ("unanswered" as const),
        overridden: true,
      };
    });

    const recalculated = recalculateGrading(nextQuestions, validMarks);
    const snapped =
      studentAnchors.length > 0
        ? snapQuestionsToAnchors(recalculated.questions, studentAnchors)
        : recalculated.questions;
    setResult({
      ...result,
      questions: snapped,
      summary: recalculated.summary,
      marksPerQuestion: validMarks,
    });
    setActiveQuestionNumber(questionNumber);
  };

  const handleReset = () => {
    setTeacherSheet(null);
    setStudentSheet(null);
    setStudentAnchors([]);
    setResult(null);
    setErrorMessage(null);
    setActiveQuestionNumber(null);
  };

  const isBusy = stage !== "idle" || convertingRole !== null;
  const canGrade = Boolean(teacherSheet && studentSheet) && !isBusy;

  return (
    <div className="flex min-h-dvh flex-col bg-[#0a0a0a] text-zinc-100">
      {/* Top Header */}
      <header className="border-b border-[#1a1a1a] bg-[#0a0a0a]/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <CheckCheck className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-zinc-50 sm:text-xl">
                SnapGrade
              </h1>
              <p className="text-xs text-zinc-400">
                Instant AI-assisted MCQ sheet grading
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2 rounded-lg border border-[#1a1a1a] bg-[#101010] px-3 py-1">
              <label
                htmlFor="marks-per-question"
                className="text-xs font-medium whitespace-nowrap text-zinc-400"
              >
                Marks / Q
              </label>
              <Input
                id="marks-per-question"
                type="number"
                min="0.25"
                max="100"
                step="0.25"
                inputMode="decimal"
                value={marksPerQuestionInput}
                onChange={(e) => handleMarksChange(e.target.value)}
                disabled={isBusy}
                className="min-h-11 w-16 border-[#262626] bg-[#161616] text-center font-mono text-sm text-zinc-100"
              />
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={handleLoadDemoSheets}
              disabled={isBusy}
              className="min-h-11 border-[#262626] bg-[#121212] px-3.5 text-xs font-medium text-zinc-100 hover:bg-[#1a1a1a]"
            >
              <Wand2 className="size-4 text-emerald-400" aria-hidden="true" />
              Load Demo Sheets
            </Button>

            {(teacherSheet || studentSheet || result) && (
              <Button
                type="button"
                variant="ghost"
                onClick={handleReset}
                disabled={isBusy}
                className="min-h-11 px-3 text-xs text-zinc-400 hover:bg-[#161616] hover:text-zinc-100"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                Reset
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 pb-24 sm:px-6 sm:pb-10 lg:px-8">
        {errorMessage && (
          <Alert
            variant="destructive"
            className="border-red-500/40 bg-red-950/25 text-red-200"
          >
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>Grading Error</AlertTitle>
            <AlertDescription className="text-red-300">
              {errorMessage}
            </AlertDescription>
          </Alert>
        )}

        {/* Upload Zone */}
        <section aria-label="Upload answer sheets">
          <div className="grid grid-cols-1 gap-4 sm:gap-6 md:grid-cols-2">
            <SheetUploadCard
              title="Teacher Answer Key"
              description="Upload or snap multiple photos/PDFs of the marked answer key"
              sheet={teacherSheet}
              isConverting={convertingRole === "teacher"}
              disabled={stage !== "idle"}
              onFilesSelected={(files, mode) =>
                handleFilesSelected("teacher", files, mode)
              }
              onRemovePage={(idx) => handleRemovePage("teacher", idx)}
              onClear={() => {
                setTeacherSheet(null);
                setResult(null);
              }}
              onOpenFullscreen={(idx) => {
                if (!teacherSheet) return;
                setFullscreen({
                  open: true,
                  title: "Teacher Answer Key",
                  images: teacherSheet.images,
                  pageLabels: teacherSheet.pageLabels,
                  initialIndex: idx,
                });
              }}
            />

            <SheetUploadCard
              title="Student Answer Sheet"
              description="Upload or snap multiple photos/PDFs of the student's ticked sheet"
              sheet={studentSheet}
              isConverting={convertingRole === "student"}
              disabled={stage !== "idle"}
              onFilesSelected={(files, mode) =>
                handleFilesSelected("student", files, mode)
              }
              onRemovePage={(idx) => handleRemovePage("student", idx)}
              onClear={() => {
                setStudentSheet(null);
                setResult(null);
              }}
              onOpenFullscreen={(idx) => {
                if (!studentSheet) return;
                setFullscreen({
                  open: true,
                  title: "Student Answer Sheet",
                  images: studentSheet.images,
                  pageLabels: studentSheet.pageLabels,
                  initialIndex: idx,
                });
              }}
            />
          </div>
        </section>

        {/* Primary Action */}
        <div className="flex flex-col items-center justify-center gap-3">
          <Button
            type="button"
            onClick={handleGrade}
            disabled={!canGrade}
            className={cn(
              "min-h-11 w-full sm:w-auto rounded-lg px-7 text-sm font-semibold transition-all",
              (canGrade || isBusy || result) && "hidden sm:inline-flex",
              canGrade
                ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                : "bg-[#1a1a1a] text-zinc-500"
            )}
          >
            {isBusy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="size-4" aria-hidden="true" />
            )}
            <span>{STAGE_LABEL[stage]}</span>
          </Button>

          {stage !== "idle" && (
            <div
              aria-live="polite"
              className="flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-400"
            >
              <Badge
                variant="outline"
                className={cn(
                  "border-[#262626]",
                  stage === "converting" &&
                    "border-emerald-500/50 text-emerald-300"
                )}
              >
                1. Converting Files
              </Badge>
              <span aria-hidden="true">→</span>
              <Badge
                variant="outline"
                className={cn(
                  "border-[#262626]",
                  stage === "reading-key" &&
                    "border-emerald-500/50 text-emerald-300"
                )}
              >
                2. Reading Teacher Key
              </Badge>
              <span aria-hidden="true">→</span>
              <Badge
                variant="outline"
                className={cn(
                  "border-[#262626]",
                  stage === "grading-student" &&
                    "border-emerald-500/50 text-emerald-300"
                )}
              >
                3. Grading Student Sheet
              </Badge>
            </div>
          )}
        </div>

        {/* Graded Output Workspace */}
        {result && studentSheet && (
          <section
            aria-label="Grading results"
            className="flex flex-col gap-5"
          >
            {/* Score Summary Strip */}
            <Card className="border border-[#1a1a1a] bg-[#101010] shadow-none ring-0">
              <CardContent className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  <div className="rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-3">
                    <p className="text-xs text-zinc-400">Total Score</p>
                    <p className="mt-1 font-mono text-lg font-bold text-zinc-50 sm:text-xl">
                      {result.summary.totalScore}{" "}
                      <span className="text-sm font-normal text-zinc-400">
                        / {result.summary.maxScore}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-3">
                    <p className="text-xs text-zinc-400">Percentage</p>
                    <p
                      className={cn(
                        "mt-1 font-mono text-lg font-bold sm:text-xl",
                        result.summary.percentage >= 50
                          ? "text-emerald-400"
                          : "text-red-400"
                      )}
                    >
                      {result.summary.percentage}%
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-3">
                    <p className="text-xs text-zinc-400">Correct / Wrong</p>
                    <p className="mt-1 font-mono text-lg font-bold sm:text-xl">
                      <span className="text-emerald-400">
                        {result.summary.correctCount}✓
                      </span>{" "}
                      <span className="text-zinc-600">/</span>{" "}
                      <span className="text-red-400">
                        {result.summary.wrongCount}✗
                      </span>
                    </p>
                  </div>

                  <div className="rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-3">
                    <p className="text-xs text-zinc-400">Blank</p>
                    <p className="mt-1 font-mono text-lg font-bold text-zinc-300 sm:text-xl">
                      {result.summary.unansweredCount}
                    </p>
                  </div>

                  <div className="col-span-2 rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-3 sm:col-span-1">
                    <p className="text-xs text-zinc-400">Ambiguous</p>
                    <p className="mt-1 font-mono text-lg font-bold text-amber-400 sm:text-xl">
                      {result.summary.ambiguousCount}
                    </p>
                  </div>
                </div>

                <div className="hidden sm:flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => canvasRef.current?.exportPng()}
                    className="min-h-11 border-[#262626] bg-[#161616] px-4 text-xs font-medium text-zinc-100 hover:bg-[#202020]"
                  >
                    <Download className="size-4" aria-hidden="true" />
                    Download PNG
                  </Button>
                  <Button
                    type="button"
                    onClick={() => canvasRef.current?.exportPdf()}
                    className="min-h-11 bg-zinc-100 px-4 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                  >
                    <FileDown className="size-4" aria-hidden="true" />
                    Download PDF
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Mobile & Tablet Tabs Switcher */}
            <div className="lg:hidden">
              <Tabs
                value={mobileTab}
                onValueChange={(val) =>
                  setMobileTab(val as "sheet" | "breakdown")
                }
              >
                <TabsList className="grid h-auto w-full grid-cols-2 border border-[#1a1a1a] bg-[#101010] p-1">
                  <TabsTrigger
                    value="sheet"
                    className="min-h-11 text-xs font-medium data-active:bg-[#1c1c1c] data-active:text-zinc-50"
                  >
                    Graded Sheet
                  </TabsTrigger>
                  <TabsTrigger
                    value="breakdown"
                    className="min-h-11 text-xs font-medium data-active:bg-[#1c1c1c] data-active:text-zinc-50"
                  >
                    Question Breakdown ({result.questions.length})
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {/* Split Workspace (Desktop) / Tabbed View (Mobile & Tablet) */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div
                className={cn(
                  "min-w-0 lg:col-span-7 lg:block",
                  mobileTab === "sheet" ? "block" : "hidden"
                )}
              >
                <AnnotatedSheetCanvas
                  ref={canvasRef}
                  studentImages={studentSheet.images}
                  questions={result.questions}
                  summary={result.summary}
                  activeQuestionNumber={activeQuestionNumber}
                  onInspectAnnotated={(annotatedImages, pageIndex) =>
                    setFullscreen({
                      open: true,
                      title: "Graded Student Sheet",
                      images: annotatedImages,
                      initialIndex: pageIndex,
                    })
                  }
                />
              </div>

              <div
                className={cn(
                  "min-w-0 lg:col-span-5 lg:block",
                  mobileTab === "breakdown" ? "block" : "hidden"
                )}
              >
                <BreakdownPanel
                  questions={result.questions}
                  availableOptions={result.availableOptions}
                  activeQuestionNumber={activeQuestionNumber}
                  onSelectQuestion={setActiveQuestionNumber}
                  onOverrideOption={handleOverrideOption}
                />
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Sticky Mobile Action Bar */}
      {(canGrade || isBusy || result) && (
        <div className="sticky bottom-0 z-20 border-t border-[#1a1a1a] bg-[#0a0a0a]/95 px-4 py-3 backdrop-blur sm:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={handleGrade}
              disabled={!canGrade}
              className={cn(
                "min-h-11 flex-1 rounded-lg px-4 text-xs font-semibold",
                canGrade
                  ? "bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                  : "bg-[#1a1a1a] text-zinc-500"
              )}
            >
              {isBusy ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="size-4" aria-hidden="true" />
              )}
              <span>{STAGE_LABEL[stage]}</span>
            </Button>

            {result && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => canvasRef.current?.exportPng()}
                  className="min-h-11 border-[#262626] bg-[#161616] px-3 text-xs font-medium text-zinc-100"
                >
                  <Download className="size-4" aria-hidden="true" />
                  PNG
                </Button>
                <Button
                  type="button"
                  onClick={() => canvasRef.current?.exportPdf()}
                  className="min-h-11 bg-zinc-100 px-3 text-xs font-semibold text-zinc-950"
                >
                  <FileDown className="size-4" aria-hidden="true" />
                  PDF
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen Image Inspection Modal */}
      <ImagePreviewDialog
        key={
          fullscreen.open
            ? `${fullscreen.title}-${fullscreen.initialIndex}-${fullscreen.images.length}`
            : "closed"
        }
        open={fullscreen.open}
        title={fullscreen.title}
        images={fullscreen.images}
        pageLabels={fullscreen.pageLabels}
        initialIndex={fullscreen.initialIndex}
        onClose={() =>
          setFullscreen((prev) => ({
            ...prev,
            open: false,
          }))
        }
      />
    </div>
  );
}
