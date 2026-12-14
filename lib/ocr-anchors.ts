import type { BoundingBox, GradedQuestion } from "@/lib/types";

export interface OcrWordBox {
  text: string;
  x0: number; // normalized 0..1000
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrLineBox {
  text: string;
  x0: number; // normalized 0..1000
  y0: number;
  x1: number;
  y1: number;
  words: OcrWordBox[];
}

export interface QuestionAnchor {
  pageIndex: number;
  questionNumber: number;
  headerBox: BoundingBox; // [ymin, xmin, ymax, xmax] 0..1000
  optionsAreaBox: BoundingBox; // [ymin, xmin, ymax, xmax] 0..1000
  optionBoxes: Record<string, BoundingBox>; // "A" -> [ymin, xmin, ymax, xmax]
}

const QUESTION_HEADER_RE =
  /^(?:Q\.?\s*|Question\s*)?(\d{1,3})\s*(?:[.):\-]\s+|\s+)(.+)$/i;
const QUESTION_ONLY_NUM_RE = /^(?:Q\.?\s*)?(\d{1,3})[.):]?$/i;
const VERTICAL_OPTION_RE =
  /^\s*[\(\[]?\s*([A-E])\s*[\)\].:\-]\s*(.*)$/i;
const INLINE_OPTION_TOKEN_RE = /^[\(\[]?([A-E])[\)\].:]$/i;
const INLINE_PAREN_OPTION_RE = /^\(([A-E])\)$/i;

function normalizeBbox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  imgW: number,
  imgH: number
): BoundingBox {
  const safeW = Math.max(1, imgW);
  const safeH = Math.max(1, imgH);
  return [
    Math.max(0, Math.min(1000, Math.round((y0 / safeH) * 1000))),
    Math.max(0, Math.min(1000, Math.round((x0 / safeW) * 1000))),
    Math.max(0, Math.min(1000, Math.round((y1 / safeH) * 1000))),
    Math.max(0, Math.min(1000, Math.round((x1 / safeW) * 1000))),
  ];
}

function matchQuestionHeader(line: OcrLineBox): number | null {
  const text = line.text.trim();
  if (!text) return null;
  // Never confuse an option line like "(A) 10 kg" with a question header
  if (/^[\(\[]?[A-E][\)\].:\-]/i.test(text)) return null;

  const fullMatch = QUESTION_HEADER_RE.exec(text);
  if (fullMatch) {
    const num = Number(fullMatch[1]);
    // Guard against decimal numbers like "1.67 kg" (QUESTION_HEADER_RE requires whitespace after punctuation)
    if (Number.isInteger(num) && num >= 1 && num <= 200) {
      return num;
    }
  }

  const numOnly = QUESTION_ONLY_NUM_RE.exec(text);
  if (numOnly && line.x0 < 260) {
    const num = Number(numOnly[1]);
    if (Number.isInteger(num) && num >= 1 && num <= 200) {
      return num;
    }
  }

  return null;
}

function extractInlineOptions(line: OcrLineBox): Record<string, BoundingBox> {
  const found: Array<{ letter: string; idx: number; box: BoundingBox }> = [];
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i].text.trim();
    const m = INLINE_OPTION_TOKEN_RE.exec(w) ?? INLINE_PAREN_OPTION_RE.exec(w);
    if (m) {
      const letter = m[1].toUpperCase();
      if (!found.some((f) => f.letter === letter)) {
        found.push({
          letter,
          idx: i,
          box: [line.words[i].y0, line.words[i].x0, line.words[i].y1, line.words[i].x1],
        });
      }
    }
  }

  if (found.length < 2) return {};

  const result: Record<string, BoundingBox> = {};
  for (let k = 0; k < found.length; k++) {
    const curr = found[k];
    const next = found[k + 1];
    // Span horizontally from the option letter to just before the next option letter (or line end)
    const rightWordIdx = next ? Math.max(curr.idx, next.idx - 1) : line.words.length - 1;
    const rightX = Math.max(curr.box[3], line.words[rightWordIdx].x1);
    const minY = Math.min(curr.box[0], line.words[rightWordIdx].y0);
    const maxY = Math.max(curr.box[2], line.words[rightWordIdx].y1);
    result[curr.letter] = [minY, curr.box[1], maxY, rightX];
  }
  return result;
}

function interpolateMissingOptions(
  optionBoxes: Record<string, BoundingBox>,
  optionsAreaBox: BoundingBox
): Record<string, BoundingBox> {
  const letters = ["A", "B", "C", "D", "E"];
  const present = letters.filter((l) => Boolean(optionBoxes[l]));
  if (present.length < 2) return optionBoxes;

  // Check if options are arranged vertically (distinct Y centers)
  const sortedPresent = present
    .map((l) => ({
      letter: l,
      idx: letters.indexOf(l),
      box: optionBoxes[l],
      cy: (optionBoxes[l][0] + optionBoxes[l][2]) / 2,
    }))
    .sort((a, b) => a.idx - b.idx);

  const isVertical =
    Math.abs(sortedPresent[sortedPresent.length - 1].cy - sortedPresent[0].cy) > 18;
  if (!isVertical) return optionBoxes;

  const first = sortedPresent[0];
  const last = sortedPresent[sortedPresent.length - 1];
  const stepY = (last.cy - first.cy) / Math.max(1, last.idx - first.idx);
  const avgHeight = Math.max(
    14,
    Math.round(
      sortedPresent.reduce((sum, p) => sum + (p.box[2] - p.box[0]), 0) /
        sortedPresent.length
    )
  );
  const avgXmin = Math.round(
    sortedPresent.reduce((sum, p) => sum + p.box[1], 0) / sortedPresent.length
  );
  const avgXmax = Math.round(
    sortedPresent.reduce((sum, p) => sum + p.box[3], 0) / sortedPresent.length
  );

  const filled: Record<string, BoundingBox> = { ...optionBoxes };
  const maxPresentIdx = last.idx;
  for (let idx = 0; idx <= maxPresentIdx; idx++) {
    const l = letters[idx];
    if (!filled[l]) {
      const cy = Math.round(first.cy + (idx - first.idx) * stepY);
      const y0 = Math.max(optionsAreaBox[0], cy - Math.round(avgHeight / 2));
      const y1 = Math.min(1000, cy + Math.round(avgHeight / 2));
      filled[l] = [y0, avgXmin, Math.max(y0 + 10, y1), avgXmax];
    }
  }
  return filled;
}

function parseColumnLines(
  lines: OcrLineBox[],
  pageIndex: number
): QuestionAnchor[] {
  const sorted = lines
    .slice()
    .sort((a, b) => (a.y0 !== b.y0 ? a.y0 - b.y0 : a.x0 - b.x0));

  const headers: Array<{ questionNumber: number; lineIdx: number; line: OcrLineBox }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const qNum = matchQuestionHeader(sorted[i]);
    if (qNum !== null) {
      // Avoid duplicate same-line/adjacent false triggers
      const prev = headers[headers.length - 1];
      if (!prev || prev.questionNumber !== qNum) {
        headers.push({ questionNumber: qNum, lineIdx: i, line: sorted[i] });
      }
    }
  }

  const anchors: QuestionAnchor[] = [];
  for (let h = 0; h < headers.length; h++) {
    const curr = headers[h];
    const next = headers[h + 1];
    const endLineIdx = next ? next.lineIdx : sorted.length;
    const blockLines = sorted.slice(curr.lineIdx, endLineIdx);

    const headerBox: BoundingBox = [
      curr.line.y0,
      curr.line.x0,
      curr.line.y1,
      curr.line.x1,
    ];

    let optionBoxes: Record<string, BoundingBox> = {};

    // Check inline options on header or sub-lines first
    for (const line of blockLines) {
      const inline = extractInlineOptions(line);
      if (Object.keys(inline).length >= 2) {
        optionBoxes = { ...optionBoxes, ...inline };
      }
    }

    // Check vertical single-option lines (skipping header unless inline matched)
    if (Object.keys(optionBoxes).length === 0) {
      for (let li = 1; li < blockLines.length; li++) {
        const line = blockLines[li];
        const m = VERTICAL_OPTION_RE.exec(line.text);
        if (m) {
          const letter = m[1].toUpperCase();
          if (!optionBoxes[letter]) {
            optionBoxes[letter] = [line.y0, line.x0, line.y1, line.x1];
          }
        }
      }
    }

    // Compute optionsAreaBox spanning all option lines (never the question header unless inline)
    const optionValues = Object.values(optionBoxes);
    let optionsAreaBox: BoundingBox;
    if (optionValues.length > 0) {
      const ymin = Math.min(...optionValues.map((b) => b[0]));
      const xmin = Math.min(...optionValues.map((b) => b[1]));
      const ymax = Math.max(...optionValues.map((b) => b[2]));
      const xmax = Math.max(...optionValues.map((b) => b[3]));
      optionsAreaBox = [ymin, xmin, ymax, xmax];
      optionBoxes = interpolateMissingOptions(optionBoxes, optionsAreaBox);
    } else if (blockLines.length > 1) {
      const subLines = blockLines.slice(1);
      optionsAreaBox = [
        Math.min(...subLines.map((l) => l.y0)),
        Math.min(...subLines.map((l) => l.x0)),
        Math.max(...subLines.map((l) => l.y1)),
        Math.max(...subLines.map((l) => l.x1)),
      ];
    } else {
      const nextY = next ? next.line.y0 - 6 : Math.min(980, headerBox[2] + 80);
      const y0 = Math.min(nextY - 12, headerBox[2] + 6);
      optionsAreaBox = [
        Math.max(0, y0),
        headerBox[1],
        Math.max(y0 + 16, nextY),
        headerBox[3],
      ];
    }

    anchors.push({
      pageIndex,
      questionNumber: curr.questionNumber,
      headerBox,
      optionsAreaBox,
      optionBoxes,
    });
  }

  return anchors;
}

export function parsePageQuestionAnchors(
  lines: OcrLineBox[],
  pageIndex: number
): QuestionAnchor[] {
  if (lines.length === 0) return [];

  // Detect whether question headers are split into two side-by-side columns
  const headerLines = lines.filter((l) => matchQuestionHeader(l) !== null);
  const leftHeaders = headerLines.filter((l) => l.x0 < 440);
  const rightHeaders = headerLines.filter((l) => l.x0 >= 460);

  if (leftHeaders.length >= 2 && rightHeaders.length >= 2) {
    const leftLines = lines.filter((l) => l.x0 < 470);
    const rightLines = lines.filter((l) => l.x0 >= 470);
    return [
      ...parseColumnLines(leftLines, pageIndex),
      ...parseColumnLines(rightLines, pageIndex),
    ];
  }

  return parseColumnLines(lines, pageIndex);
}

async function getImageDimensions(
  dataUrl: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
    img.onerror = () => reject(new Error("Failed to read image size for OCR."));
    img.src = dataUrl;
  });
}

/**
 * Runs client-side Tesseract.js OCR across student sheet pages to extract exact
 * deterministic bounding boxes for every question and option line.
 */
export async function extractStudentAnchorsClient(
  studentImages: string[]
): Promise<QuestionAnchor[]> {
  if (studentImages.length === 0) return [];

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");
  const allAnchors: QuestionAnchor[] = [];

  try {
    for (let pageIndex = 0; pageIndex < studentImages.length; pageIndex++) {
      const dataUrl = studentImages[pageIndex];
      const { width, height } = await getImageDimensions(dataUrl);
      const result = await worker.recognize(dataUrl, {}, { blocks: true });

      const ocrLines: OcrLineBox[] = [];
      const blocks = result.data.blocks ?? [];
      for (const block of blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            const trimmed = line.text.trim();
            if (!trimmed) continue;
            const [y0, x0, y1, x1] = normalizeBbox(
              line.bbox.x0,
              line.bbox.y0,
              line.bbox.x1,
              line.bbox.y1,
              width,
              height
            );
            const words: OcrWordBox[] = (line.words ?? []).map((w) => {
              const [wy0, wx0, wy1, wx1] = normalizeBbox(
                w.bbox.x0,
                w.bbox.y0,
                w.bbox.x1,
                w.bbox.y1,
                width,
                height
              );
              return { text: w.text, x0: wx0, y0: wy0, x1: wx1, y1: wy1 };
            });

            ocrLines.push({
              text: trimmed,
              x0,
              y0,
              x1,
              y1,
              words,
            });
          }
        }
      }

      allAnchors.push(...parsePageQuestionAnchors(ocrLines, pageIndex));
    }
  } finally {
    await worker.terminate();
  }

  return allAnchors;
}

/**
 * Snaps graded questions to deterministic OCR option/question bounding boxes
 * when available, eliminating VLM vertical drift. If OCR missed an isolated
 * question while finding surrounding questions, interpolates between neighbors.
 */
export function snapQuestionsToAnchors(
  questions: GradedQuestion[],
  anchors: QuestionAnchor[]
): GradedQuestion[] {
  if (anchors.length === 0) return questions;

  const anchorMap = new Map<number, QuestionAnchor>();
  for (const a of anchors) {
    if (!anchorMap.has(a.questionNumber)) {
      anchorMap.set(a.questionNumber, a);
    }
  }

  const firstPass = questions.map((q) => {
    const anchor = anchorMap.get(q.questionNumber);
    if (!anchor) return { q, anchored: false };

    const selected = q.selectedOption?.trim().toUpperCase() ?? null;
    const snappedBox: BoundingBox =
      (selected && anchor.optionBoxes[selected]) ||
      anchor.optionsAreaBox ||
      anchor.headerBox;

    return {
      q: {
        ...q,
        pageIndex: anchor.pageIndex,
        box_2d: snappedBox,
      },
      anchored: true,
    };
  });

  // Interpolate any unanchored question between nearest anchored neighbors on the same page
  return firstPass.map((item, idx) => {
    if (item.anchored) return item.q;

    let prevAnchored: GradedQuestion | null = null;
    for (let p = idx - 1; p >= 0; p--) {
      if (firstPass[p].anchored) {
        prevAnchored = firstPass[p].q;
        break;
      }
    }

    let nextAnchored: GradedQuestion | null = null;
    for (let n = idx + 1; n < firstPass.length; n++) {
      if (firstPass[n].anchored) {
        nextAnchored = firstPass[n].q;
        break;
      }
    }

    if (
      prevAnchored &&
      nextAnchored &&
      prevAnchored.pageIndex === nextAnchored.pageIndex
    ) {
      const y0 = Math.round(
        (prevAnchored.box_2d[2] + nextAnchored.box_2d[0]) / 2 - 12
      );
      const y1 = Math.min(980, y0 + 24);
      return {
        ...item.q,
        pageIndex: prevAnchored.pageIndex,
        box_2d: [
          Math.max(10, y0),
          prevAnchored.box_2d[1],
          Math.max(24, y1),
          prevAnchored.box_2d[3],
        ],
      };
    }

    if (prevAnchored) {
      const y0 = Math.min(940, prevAnchored.box_2d[2] + 36);
      return {
        ...item.q,
        pageIndex: prevAnchored.pageIndex,
        box_2d: [y0, prevAnchored.box_2d[1], Math.min(980, y0 + 24), prevAnchored.box_2d[3]],
      };
    }

    if (nextAnchored) {
      const y0 = Math.max(20, nextAnchored.box_2d[0] - 60);
      return {
        ...item.q,
        pageIndex: nextAnchored.pageIndex,
        box_2d: [y0, nextAnchored.box_2d[1], Math.min(980, y0 + 24), nextAnchored.box_2d[3]],
      };
    }

    return item.q;
  });
}
