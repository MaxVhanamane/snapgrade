"use client";

import { AlertTriangle, Check, HelpCircle, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { GradedQuestion } from "@/lib/types";
import { cn } from "cn";

interface BreakdownPanelProps {
  questions: GradedQuestion[];
  availableOptions: string[];
  activeQuestionNumber: number | null;
  onSelectQuestion: (questionNumber: number) => void;
  onOverrideOption: (
    questionNumber: number,
    option: string | null
  ) => void;
}

function StatusPill({ question }: { question: GradedQuestion }) {
  if (question.isCorrect) {
    return (
      <Badge className="border border-emerald-500/30 bg-emerald-500/15 text-emerald-300">
        <Check className="size-3" aria-hidden="true" />
        Correct
      </Badge>
    );
  }
  if (question.status === "ambiguous") {
    return (
      <Badge className="border border-amber-500/30 bg-amber-500/15 text-amber-300">
        <AlertTriangle className="size-3" aria-hidden="true" />
        Ambiguous
      </Badge>
    );
  }
  if (question.status === "unanswered") {
    return (
      <Badge className="border border-zinc-700 bg-zinc-800/70 text-zinc-300">
        <HelpCircle className="size-3" aria-hidden="true" />
        Blank
      </Badge>
    );
  }
  return (
    <Badge className="border border-red-500/30 bg-red-500/15 text-red-300">
      <X className="size-3" aria-hidden="true" />
      Wrong
    </Badge>
  );
}

function OptionOverrideButtons({
  question,
  availableOptions,
  onOverrideOption,
}: {
  question: GradedQuestion;
  availableOptions: string[];
  onOverrideOption: (questionNumber: number, option: string | null) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label={`Override student answer for question ${question.questionNumber}`}
    >
      {availableOptions.map((opt) => {
        const isSelected =
          question.status === "answered" && question.selectedOption === opt;
        const isKey = question.correctOption === opt;
        return (
          <button
            key={opt}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOverrideOption(question.questionNumber, opt);
            }}
            aria-pressed={isSelected}
            aria-label={`Set Q${question.questionNumber} student answer to ${opt}`}
            className={cn(
              "inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300",
              isSelected
                ? isKey
                  ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                  : "border-red-500 bg-red-500/20 text-red-200"
                : isKey
                  ? "border-emerald-500/30 bg-[#141414] text-emerald-400/80 hover:border-emerald-500/60 hover:bg-[#1b1b1b]"
                  : "border-[#262626] bg-[#141414] text-zinc-300 hover:border-zinc-600 hover:bg-[#1c1c1c]"
            )}
          >
            {opt}
          </button>
        );
      })}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOverrideOption(question.questionNumber, null);
        }}
        aria-pressed={question.status === "unanswered"}
        aria-label={`Mark Q${question.questionNumber} as unanswered`}
        className={cn(
          "inline-flex min-h-11 items-center justify-center rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300",
          question.status === "unanswered"
            ? "border-zinc-500 bg-zinc-800 text-zinc-100"
            : "border-[#262626] bg-[#141414] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
        )}
      >
        Blank
      </button>
    </div>
  );
}

export function BreakdownPanel({
  questions,
  availableOptions,
  activeQuestionNumber,
  onSelectQuestion,
  onOverrideOption,
}: BreakdownPanelProps) {
  return (
    <Card className="border border-[#1a1a1a] bg-[#101010] shadow-none ring-0">
      <CardHeader className="border-b border-[#1a1a1a] pb-4">
        <CardTitle className="text-base font-semibold text-zinc-100">
          Question Breakdown
        </CardTitle>
        <CardDescription className="text-xs text-zinc-400">
          Tap any option pill to override a detected answer. The score and
          canvas update instantly.
        </CardDescription>
      </CardHeader>

      <CardContent className="p-0">
        {/* Mobile & Tablet stacked list */}
        <div className="divide-y divide-[#1a1a1a] lg:hidden">
          {questions.map((q) => {
            const isActive = activeQuestionNumber === q.questionNumber;
            return (
              <div
                key={q.questionNumber}
                onClick={() => onSelectQuestion(q.questionNumber)}
                className={cn(
                  "flex flex-col gap-3 p-4 transition-colors",
                  isActive ? "bg-[#171717]" : "hover:bg-[#141414]"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-zinc-100">
                      Q{q.questionNumber}
                    </span>
                    <span className="text-xs text-zinc-400">
                      Key:{" "}
                      <strong className="font-mono text-zinc-100">
                        {q.correctOption}
                      </strong>
                    </span>
                    {q.teacherConfidence === "low" && (
                      <Badge
                        variant="outline"
                        className="border-amber-500/40 text-amber-300"
                      >
                        Low Key Conf.
                      </Badge>
                    )}
                    {q.overridden && (
                      <Badge
                        variant="outline"
                        className="border-sky-500/40 text-sky-300"
                      >
                        Edited
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill question={q} />
                    <span className="font-mono text-xs font-semibold text-zinc-200">
                      {q.marksAwarded} / {q.maxMarks}
                    </span>
                  </div>
                </div>

                <OptionOverrideButtons
                  question={q}
                  availableOptions={availableOptions}
                  onOverrideOption={onOverrideOption}
                />
              </div>
            );
          })}
        </div>

        {/* Desktop table */}
        <div className="hidden lg:block max-h-[70dvh] overflow-y-auto">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-[#101010]">
              <TableRow className="border-[#1a1a1a] hover:bg-transparent">
                <TableHead scope="col" className="w-16 pl-4 text-zinc-400">
                  Q#
                </TableHead>
                <TableHead scope="col" className="w-16 text-zinc-400">
                  Key
                </TableHead>
                <TableHead scope="col" className="text-zinc-400">
                  Student (Tap to Override)
                </TableHead>
                <TableHead scope="col" className="text-zinc-400">
                  Status
                </TableHead>
                <TableHead scope="col" className="pr-4 text-right text-zinc-400">
                  Marks
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {questions.map((q) => {
                const isActive = activeQuestionNumber === q.questionNumber;
                return (
                  <TableRow
                    key={q.questionNumber}
                    onClick={() => onSelectQuestion(q.questionNumber)}
                    className={cn(
                      "cursor-pointer border-[#1a1a1a]",
                      isActive ? "bg-[#171717]" : "hover:bg-[#141414]"
                    )}
                  >
                    <TableCell className="pl-4 font-mono font-semibold text-zinc-100">
                      Q{q.questionNumber}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex size-7 items-center justify-center rounded border border-[#2a2a2a] bg-[#161616] font-mono text-xs font-bold text-zinc-100">
                          {q.correctOption}
                        </span>
                        {q.teacherConfidence === "low" && (
                          <span
                            title="Low confidence reading on Teacher Key"
                            className="text-amber-400"
                          >
                            <AlertTriangle className="size-3.5" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <OptionOverrideButtons
                        question={q}
                        availableOptions={availableOptions}
                        onOverrideOption={onOverrideOption}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StatusPill question={q} />
                        {q.overridden && (
                          <span className="text-[11px] text-sky-400">
                            Manual edit
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="pr-4 text-right font-mono text-xs font-semibold text-zinc-200">
                      {q.marksAwarded} / {q.maxMarks}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
