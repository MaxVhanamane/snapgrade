"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight, Expand } from "lucide-react";
import { jsPDF } from "jspdf";
import { Button } from "@/components/ui/button";
import type { GradedQuestion, GradingSummary } from "@/lib/types";
import { cn } from "cn";

export interface AnnotatedSheetCanvasHandle {
  exportPng: () => void;
  exportPdf: () => void;
}

interface AnnotatedSheetCanvasProps {
  studentImages: string[];
  questions: GradedQuestion[];
  summary: GradingSummary;
  activeQuestionNumber?: number | null;
  onInspectAnnotated?: (annotatedImages: string[], pageIndex: number) => void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawScoreStamp(
  ctx: CanvasRenderingContext2D,
  imgWidth: number,
  summary: GradingSummary,
) {
  const scale = Math.max(0.65, imgWidth / 1100);
  const pad = Math.round(12 * scale);
  const scoreText = `SCORE: ${summary.totalScore} / ${summary.maxScore} (${summary.percentage}%)`;
  const subText = `${summary.correctCount}✓  ${summary.wrongCount}✗  ${summary.unansweredCount} blank  ${summary.ambiguousCount} ambig`;

  const mainFontSize = Math.round(18 * scale);
  const subFontSize = Math.round(12 * scale);

  ctx.save();
  ctx.font = `700 ${mainFontSize}px system-ui, -apple-system, sans-serif`;
  const mainWidth = ctx.measureText(scoreText).width;
  ctx.font = `600 ${subFontSize}px system-ui, -apple-system, sans-serif`;
  const subWidth = ctx.measureText(subText).width;

  const boxWidth = Math.min(
    imgWidth - pad * 2,
    Math.ceil(Math.max(mainWidth, subWidth) + 30 * scale),
  );
  const boxHeight = Math.round(54 * scale);
  const x = Math.max(pad, imgWidth - boxWidth - pad);
  const y = pad;

  const accentColor = summary.percentage >= 50 ? "#16a34a" : "#dc2626";
  const bgTint =
    summary.percentage >= 50
      ? "rgba(240, 253, 244, 0.94)"
      : "rgba(254, 242, 242, 0.94)";

  ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
  ctx.shadowBlur = Math.round(10 * scale);
  ctx.shadowOffsetY = Math.round(3 * scale);

  drawRoundedRect(ctx, x, y, boxWidth, boxHeight, Math.round(10 * scale));
  ctx.fillStyle = bgTint;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(1.5, Math.round(1.75 * scale));
  ctx.strokeStyle = accentColor;
  ctx.stroke();

  // Left accent bar inside the score banner
  drawRoundedRect(
    ctx,
    x + Math.round(5 * scale),
    y + Math.round(7 * scale),
    Math.round(4 * scale),
    boxHeight - Math.round(14 * scale),
    Math.round(2 * scale),
  );
  ctx.fillStyle = accentColor;
  ctx.fill();

  ctx.fillStyle = "#0f172a";
  ctx.font = `700 ${mainFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillText(
    scoreText,
    x + Math.round(16 * scale),
    y + Math.round(9 * scale),
  );

  ctx.fillStyle = "#334155";
  ctx.font = `600 ${subFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(subText, x + Math.round(16 * scale), y + Math.round(32 * scale));
  ctx.restore();
}

function drawCheckMarkAnnotation(
  ctx: CanvasRenderingContext2D,
  anchorX: number,
  centerY: number,
  imgWidth: number,
  imgHeight: number,
  scale: number,
  highlighted: boolean,
) {
  const pillSize = Math.round(30 * scale);
  const margin = Math.round(12 * scale);
  const rightGap = anchorX < imgWidth * 0.72 ? 28 * scale : 10 * scale;
  const centerX = Math.min(
    imgWidth - margin - pillSize / 2,
    Math.max(margin + pillSize / 2, anchorX + pillSize / 2 + rightGap),
  );
  const clampedY = Math.max(
    margin + pillSize / 2,
    Math.min(imgHeight - margin - pillSize / 2, centerY),
  );

  const boxX = centerX - pillSize / 2;
  const boxY = clampedY - pillSize / 2;

  ctx.save();
  ctx.shadowColor = "rgba(22, 163, 74, 0.22)";
  ctx.shadowBlur = Math.round(8 * scale);
  ctx.shadowOffsetY = Math.round(2 * scale);

  // Soft frosted emerald stamp instead of heavy black circle
  drawRoundedRect(ctx, boxX, boxY, pillSize, pillSize, Math.round(10 * scale));
  ctx.fillStyle = highlighted
    ? "rgba(220, 252, 231, 0.98)"
    : "rgba(236, 253, 245, 0.94)";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = highlighted
    ? Math.max(2, Math.round(2.5 * scale))
    : Math.max(1.5, Math.round(1.75 * scale));
  ctx.strokeStyle = "#16a34a";
  ctx.stroke();

  // Crisp green checkmark ink
  ctx.strokeStyle = "#15803d";
  ctx.lineWidth = Math.max(2.5, Math.round(3.5 * scale));
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(centerX - 7.5 * scale, clampedY + 0.5 * scale);
  ctx.lineTo(centerX - 2 * scale, clampedY + 6.5 * scale);
  ctx.lineTo(centerX + 8.5 * scale, clampedY - 6 * scale);
  ctx.stroke();
  ctx.restore();
}

function drawWrongAnnotation(
  ctx: CanvasRenderingContext2D,
  anchorX: number,
  centerY: number,
  imgWidth: number,
  imgHeight: number,
  scale: number,
  correctOption: string,
  status: GradedQuestion["status"],
  highlighted: boolean,
) {
  const pillFontSize = Math.round(14 * scale);
  const isAmbiguous = status === "ambiguous";
  const isBlank = status === "unanswered";

  const pillLabel = isAmbiguous
    ? `Ambiguous · Ans: ${correctOption}`
    : isBlank
      ? `Blank · Ans: ${correctOption}`
      : `Ans: ${correctOption}`;

  ctx.save();
  ctx.font = `700 ${pillFontSize}px system-ui, -apple-system, sans-serif`;
  const textWidth = ctx.measureText(pillLabel).width;

  const iconSlot = Math.round(20 * scale);
  const padX = Math.round(10 * scale);
  const pillW = Math.ceil(padX * 2 + iconSlot + textWidth);
  const pillH = Math.round(30 * scale);
  const margin = Math.round(12 * scale);

  const rightGap = anchorX < imgWidth * 0.72 ? 28 * scale : 10 * scale;
  let pillX = anchorX + Math.round(rightGap);
  if (pillX + pillW > imgWidth - margin) {
    pillX = Math.max(margin, imgWidth - margin - pillW);
  }
  const pillY = Math.max(
    margin,
    Math.min(imgHeight - margin - pillH, centerY - pillH / 2),
  );

  const borderColor = isAmbiguous ? "#d97706" : "#dc2626";
  const fillColor = isAmbiguous
    ? highlighted
      ? "rgba(254, 243, 199, 0.98)"
      : "rgba(255, 251, 235, 0.95)"
    : highlighted
      ? "rgba(254, 226, 226, 0.98)"
      : "rgba(254, 242, 242, 0.95)";
  const textColor = isAmbiguous ? "#92400e" : "#991b1b";

  ctx.shadowColor = isAmbiguous
    ? "rgba(217, 119, 6, 0.18)"
    : "rgba(220, 38, 38, 0.18)";
  ctx.shadowBlur = Math.round(8 * scale);
  ctx.shadowOffsetY = Math.round(2 * scale);

  // Unified paper-friendly frosted pill badge (no black circle)
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, Math.round(9 * scale));
  ctx.fillStyle = fillColor;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = highlighted
    ? Math.max(2, Math.round(2.5 * scale))
    : Math.max(1.5, Math.round(1.6 * scale));
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  // Left icon inside pill: ? for ambiguous, subtle dash for blank, crisp cross for wrong
  const iconCx = pillX + padX + Math.round(6 * scale);
  const iconCy = pillY + pillH / 2;

  if (isAmbiguous) {
    ctx.fillStyle = borderColor;
    ctx.font = `800 ${Math.round(15 * scale)}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("?", iconCx, iconCy + 0.5 * scale);
    ctx.textAlign = "left";
  } else {
    const arm = Math.round(4.5 * scale);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = Math.max(2, Math.round(2.5 * scale));
    ctx.lineCap = "round";
    ctx.beginPath();
    if (isBlank) {
      ctx.moveTo(iconCx - arm, iconCy);
      ctx.lineTo(iconCx + arm, iconCy);
    } else {
      ctx.moveTo(iconCx - arm, iconCy - arm);
      ctx.lineTo(iconCx + arm, iconCy + arm);
      ctx.moveTo(iconCx + arm, iconCy - arm);
      ctx.lineTo(iconCx - arm, iconCy + arm);
    }
    ctx.stroke();
  }

  ctx.fillStyle = textColor;
  ctx.font = `700 ${pillFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText(pillLabel, pillX + padX + iconSlot, iconCy + 0.5 * scale);
  ctx.restore();
}

export const AnnotatedSheetCanvas = forwardRef<
  AnnotatedSheetCanvasHandle,
  AnnotatedSheetCanvasProps
>(function AnnotatedSheetCanvas(
  {
    studentImages,
    questions,
    summary,
    activeQuestionNumber,
    onInspectAnnotated,
  },
  ref,
) {
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(0);

  useEffect(() => {
    if (currentPage >= studentImages.length) {
      setCurrentPage(Math.max(0, studentImages.length - 1));
    }
  }, [studentImages.length, currentPage]);

  // Jump automatically to the page containing the selected question
  useEffect(() => {
    if (activeQuestionNumber == null) return;
    const target = questions.find(
      (q) => q.questionNumber === activeQuestionNumber,
    );
    if (
      target &&
      target.pageIndex >= 0 &&
      target.pageIndex < studentImages.length
    ) {
      setCurrentPage(target.pageIndex);
    }
  }, [activeQuestionNumber, questions, studentImages.length]);

  useEffect(() => {
    let cancelled = false;

    async function drawAllPages() {
      try {
        setRenderError(null);
        await Promise.all(
          studentImages.map(async (src, pageIndex) => {
            const img = await new Promise<HTMLImageElement>(
              (resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () =>
                  reject(
                    new Error(
                      `Failed to load student sheet page ${pageIndex + 1}.`,
                    ),
                  );
                el.src = src;
              },
            );

            if (cancelled) return;
            const canvas = canvasRefs.current[pageIndex];
            if (!canvas) return;

            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            canvas.width = w;
            canvas.height = h;

            const ctx = canvas.getContext("2d");
            if (!ctx) return;

            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            const scale = Math.max(0.65, w / 1100);

            if (pageIndex === 0) {
              drawScoreStamp(ctx, w, summary);
            }

            const pageQuestions = questions
              .filter((q) => q.pageIndex === pageIndex)
              .slice()
              .sort((a, b) => {
                const ay = (a.box_2d[0] + a.box_2d[2]) / 2;
                const by = (b.box_2d[0] + b.box_2d[2]) / 2;
                return ay !== by
                  ? ay - by
                  : a.questionNumber - b.questionNumber;
              });

            const placedBadges: Array<{ x: number; y: number }> = [];
            const minVerticalGap = Math.round(32 * scale);
            const sameColumnThreshold = Math.round(180 * scale);
            const margin = Math.round(18 * scale);

            for (const q of pageQuestions) {
              const [ymin, xmin, ymax, xmax] = q.box_2d;
              const pxYmin = (ymin / 1000) * h;
              const pxYmax = (ymax / 1000) * h;
              const pxXmin = (xmin / 1000) * w;
              const pxXmax = (xmax / 1000) * w;

              const isOption1 =
                q.selectedOption === "A" || q.selectedOption === "1";
              let centerY =
                (pxYmin + pxYmax) / 2 + (isOption1 ? 10 * scale : 0);
              for (const prev of placedBadges) {
                if (
                  Math.abs(prev.x - pxXmax) < sameColumnThreshold &&
                  Math.abs(centerY - prev.y) < minVerticalGap
                ) {
                  centerY = prev.y + minVerticalGap;
                }
              }
              centerY = Math.max(margin, Math.min(h - margin, centerY));
              placedBadges.push({ x: pxXmax, y: centerY });

              const isHighlighted = activeQuestionNumber === q.questionNumber;

              if (isHighlighted) {
                ctx.save();
                ctx.strokeStyle = q.isCorrect
                  ? "#16a34a"
                  : q.status === "ambiguous"
                    ? "#d97706"
                    : "#dc2626";
                ctx.lineWidth = Math.max(2, Math.round(3 * scale));
                ctx.setLineDash([6 * scale, 4 * scale]);
                ctx.strokeRect(
                  Math.max(4, pxXmin - 6 * scale),
                  Math.max(4, pxYmin - 6 * scale),
                  Math.max(24, pxXmax - pxXmin + 12 * scale),
                  Math.max(24, pxYmax - pxYmin + 12 * scale),
                );
                ctx.restore();
              }

              if (q.isCorrect) {
                drawCheckMarkAnnotation(
                  ctx,
                  pxXmax,
                  centerY,
                  w,
                  h,
                  scale,
                  isHighlighted,
                );
              } else {
                drawWrongAnnotation(
                  ctx,
                  pxXmax,
                  centerY,
                  w,
                  h,
                  scale,
                  q.correctOption,
                  q.status,
                  isHighlighted,
                );
              }
            }
          }),
        );
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error
              ? err.message
              : "Failed to render annotated canvas.",
          );
        }
      }
    }

    drawAllPages();
    return () => {
      cancelled = true;
    };
  }, [studentImages, questions, summary, activeQuestionNumber]);

  useImperativeHandle(
    ref,
    () => ({
      exportPng: () => {
        const canvases = canvasRefs.current.filter(
          (c): c is HTMLCanvasElement =>
            c !== null && c.width > 0 && c.height > 0,
        );
        if (canvases.length === 0) return;

        let exportCanvas: HTMLCanvasElement;
        if (canvases.length === 1) {
          exportCanvas = canvases[0];
        } else {
          const maxWidth = Math.max(...canvases.map((c) => c.width));
          const gap = 24;
          const totalHeight =
            canvases.reduce((acc, c) => acc + c.height, 0) +
            gap * (canvases.length - 1);
          exportCanvas = document.createElement("canvas");
          exportCanvas.width = maxWidth;
          exportCanvas.height = totalHeight;
          const ctx = exportCanvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#0a0a0a";
            ctx.fillRect(0, 0, maxWidth, totalHeight);
            let offsetY = 0;
            for (const c of canvases) {
              const offsetX = Math.round((maxWidth - c.width) / 2);
              ctx.drawImage(c, offsetX, offsetY);
              offsetY += c.height + gap;
            }
          }
        }

        const link = document.createElement("a");
        link.download = `snapgrade-graded-${summary.totalScore}-of-${summary.maxScore}.png`;
        link.href = exportCanvas.toDataURL("image/png");
        link.click();
      },

      exportPdf: () => {
        const canvases = canvasRefs.current.filter(
          (c): c is HTMLCanvasElement =>
            c !== null && c.width > 0 && c.height > 0,
        );
        if (canvases.length === 0) return;

        const first = canvases[0];
        const firstOrientation =
          first.width >= first.height ? "landscape" : "portrait";
        const doc = new jsPDF({
          orientation: firstOrientation,
          unit: "px",
          format: [first.width, first.height],
          hotfixes: ["px_scaling"],
        });

        canvases.forEach((canvas, idx) => {
          const orientation =
            canvas.width >= canvas.height ? "landscape" : "portrait";
          if (idx > 0) {
            doc.addPage([canvas.width, canvas.height], orientation);
          }
          const imgData = canvas.toDataURL("image/png");
          doc.addImage(imgData, "PNG", 0, 0, canvas.width, canvas.height);
        });

        doc.save(
          `snapgrade-graded-${summary.totalScore}-of-${summary.maxScore}.pdf`,
        );
      },
    }),
    [summary.maxScore, summary.totalScore],
  );

  const handleOpenFullscreen = (pageIndex: number) => {
    if (!onInspectAnnotated) return;
    const urls = studentImages.map((fallbackSrc, idx) => {
      const c = canvasRefs.current[idx];
      if (c && c.width > 0 && c.height > 0) {
        return c.toDataURL("image/png");
      }
      return fallbackSrc;
    });
    onInspectAnnotated(urls, pageIndex);
  };

  if (renderError) {
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-950/20 p-4 text-sm text-red-300">
        {renderError}
      </div>
    );
  }

  const safePage = Math.max(0, Math.min(studentImages.length - 1, currentPage));

  return (
    <div className="flex flex-col gap-3">
      {/* Multi-page Pager Toolbar */}
      {studentImages.length > 1 && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1a1a1a] bg-[#101010] px-2 py-1.5">
          <Button
            type="button"
            variant="ghost"
            disabled={safePage === 0}
            onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
            className="min-h-11 min-w-11 px-3 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Previous
          </Button>
          <span className="font-mono text-xs font-medium text-zinc-300">
            Page {safePage + 1} of {studentImages.length}
          </span>
          <Button
            type="button"
            variant="ghost"
            disabled={safePage === studentImages.length - 1}
            onClick={() =>
              setCurrentPage((p) => Math.min(studentImages.length - 1, p + 1))
            }
            className="min-h-11 min-w-11 px-3 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
          >
            Next
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Keep all page canvases mounted for instant switching & full export */}
      {studentImages.map((_, pageIndex) => (
        <div
          key={pageIndex}
          className={cn(
            "relative overflow-hidden rounded-lg border border-[#1a1a1a] bg-black",
            pageIndex !== safePage && "hidden",
          )}
        >
          <button
            type="button"
            onClick={() => handleOpenFullscreen(pageIndex)}
            aria-label={`Inspect graded student sheet page ${pageIndex + 1} in fullscreen`}
            className="group relative block w-full cursor-zoom-in text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
          >
            <canvas
              ref={(el) => {
                canvasRefs.current[pageIndex] = el;
              }}
              aria-label={`Annotated student answer sheet page ${pageIndex + 1}`}
              className="block w-full h-auto"
            />
            <span className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-md border border-[#2a2a2a] bg-black/85 px-2.5 py-1 text-xs font-medium text-zinc-100 opacity-90 transition-opacity group-hover:opacity-100">
              <Expand className="size-3.5" aria-hidden="true" />
              Inspect Fullscreen
            </span>
          </button>
        </div>
      ))}
    </div>
  );
});
