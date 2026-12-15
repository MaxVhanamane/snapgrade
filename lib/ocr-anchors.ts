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
  optionTexts: Record<string, string>; // "A" -> option text snippet
}

const QUESTION_HEADER_RE =
  /^(?:Q\.?\s*|Question\s*)?(\d{1,3})\s*(?:[.):,\-]\s+|\s+)(.+)$/i;
const QUESTION_ONLY_NUM_RE = /^(?:Q\.?\s*)?(\d{1,3})[.):]?$/i;
const VERTICAL_OPTION_RE =
  /^\s*[vV\/\\+✓✔'~*•\-]{0,4}[\(\[]?\s*([A-E])[\)\].:\-]\s*(.*)$/;
// Matches tokens like "A)", "(B)", "VA)", "v/'B)", "+/B)", "v/C)", "A)98m/s?" (case-sensitive A-E!)
const INLINE_OPTION_PREFIX_RE =
  /^[vV\/\\+✓✔'~*•\-]{0,4}[\(\[]?([A-E])[\)\].:](.*)$/;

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
  // Strip common camera-edge OCR noise like leading pipes or bullets
  const text = line.text.trim().replace(/^[|•·\-—]+\s*/, "");
  if (!text) return null;
  // Never confuse an option line like "(A) 10 kg" with a question header
  if (/^[\(\[]?[A-E][\)\].:\-]/i.test(text)) return null;

  const fullMatch = QUESTION_HEADER_RE.exec(text);
  if (fullMatch) {
    const num = Number(fullMatch[1]);
    if (Number.isInteger(num) && num >= 1 && num <= 200) {
      return num;
    }
  }

  const numOnly = QUESTION_ONLY_NUM_RE.exec(text);
  if (numOnly && line.x0 < 280) {
    const num = Number(numOnly[1]);
    if (Number.isInteger(num) && num >= 1 && num <= 200) {
      return num;
    }
  }

  return null;
}

function extractInlineOptions(line: OcrLineBox): {
  boxes: Record<string, BoundingBox>;
  texts: Record<string, string>;
} {
  const found: Array<{
    letter: string;
    idx: number;
    inlineTail: string;
    box: BoundingBox;
  }> = [];

  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i].text.trim();
    const m = INLINE_OPTION_PREFIX_RE.exec(w);
    if (m) {
      const letter = m[1];
      const inlineTail = m[2]?.trim() ?? "";
      if (!found.some((f) => f.letter === letter)) {
        found.push({
          letter,
          idx: i,
          inlineTail,
          box: [
            line.words[i].y0,
            line.words[i].x0,
            line.words[i].y1,
            line.words[i].x1,
          ],
        });
      }
    }
  }

  if (found.length < 2) return { boxes: {}, texts: {} };

  const boxes: Record<string, BoundingBox> = {};
  const texts: Record<string, string> = {};

  for (let k = 0; k < found.length; k++) {
    const curr = found[k];
    const next = found[k + 1];
    const rightWordIdx = next
      ? Math.max(curr.idx, next.idx - 1)
      : line.words.length - 1;
    const rightX = Math.max(curr.box[3], line.words[rightWordIdx].x1);
    const minY = Math.min(curr.box[0], line.words[rightWordIdx].y0);
    const maxY = Math.max(curr.box[2], line.words[rightWordIdx].y1);
    boxes[curr.letter] = [minY, curr.box[1], maxY, rightX];

    const followingWords = line.words
      .slice(curr.idx + 1, next ? next.idx : line.words.length)
      .map((w) => w.text)
      .join(" ");
    const snippet = [curr.inlineTail, followingWords]
      .filter(Boolean)
      .join(" ")
      .replace(/\s*~~\s*/g, " ")
      .trim()
      .slice(0, 48);
    if (snippet) {
      texts[curr.letter] = snippet;
    }
  }
  return { boxes, texts };
}

function interpolateMissingOptions(
  optionBoxes: Record<string, BoundingBox>,
  optionsAreaBox: BoundingBox
): Record<string, BoundingBox> {
  const letters = ["A", "B", "C", "D", "E"];
  const present = letters.filter((l) => Boolean(optionBoxes[l]));
  if (present.length < 2) return optionBoxes;

  const sortedPresent = present
    .map((l) => ({
      letter: l,
      idx: letters.indexOf(l),
      box: optionBoxes[l],
      cy: (optionBoxes[l][0] + optionBoxes[l][2]) / 2,
    }))
    .sort((a, b) => a.idx - b.idx);

  const isVertical =
    Math.abs(sortedPresent[sortedPresent.length - 1].cy - sortedPresent[0].cy) >
    18;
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

  const headers: Array<{
    questionNumber: number;
    lineIdx: number;
    line: OcrLineBox;
  }> = [];
  for (let i = 0; i < sorted.length; i++) {
    const qNum = matchQuestionHeader(sorted[i]);
    if (qNum !== null) {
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
    let optionTexts: Record<string, string> = {};

    for (let li = 0; li < blockLines.length; li++) {
      const line = blockLines[li];
      const inline = extractInlineOptions(line);
      if (Object.keys(inline.boxes).length >= 2) {
        optionBoxes = { ...optionBoxes, ...inline.boxes };
        optionTexts = { ...optionTexts, ...inline.texts };
      } else if (li >= 1) {
        // Handle single-option lines (e.g., "D) Increasing mass" on a wrapped second line)
        const m = VERTICAL_OPTION_RE.exec(line.text);
        if (m) {
          const letter = m[1].toUpperCase();
          if (!optionBoxes[letter]) {
            optionBoxes[letter] = [line.y0, line.x0, line.y1, line.x1];
            const snippet = m[2].replace(/\s*~~\s*/g, " ").trim().slice(0, 48);
            if (snippet) {
              optionTexts[letter] = snippet;
            }
          }
        }
      }
    }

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
      optionTexts,
    });
  }

  return anchors;
}

export function parsePageQuestionAnchors(
  lines: OcrLineBox[],
  pageIndex: number
): QuestionAnchor[] {
  if (lines.length === 0) return [];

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

/**
 * Enhances phone camera photos (warm/dim lighting, shadows) into high-contrast
 * grayscale on an offscreen canvas purely for Tesseract OCR accuracy.
 */
async function buildContrastCanvasForOcr(
  dataUrl: string
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Failed to load image for OCR."));
    el.src = dataUrl;
  });

  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return { canvas, width, height };

  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Compute 5th and 85th percentile luminance to stretch paper -> white & ink -> black
  const hist = new Uint32Array(256);
  const totalPixels = width * height;
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(
      0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    );
    hist[lum]++;
  }

  let acc = 0;
  let low = 30;
  let high = 225;
  const lowTarget = totalPixels * 0.04;
  const highTarget = totalPixels * 0.78;

  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = Math.max(low + 30, v);
      break;
    }
  }

  const span = Math.max(1, high - low);
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const stretched = Math.max(
      0,
      Math.min(255, Math.round(((lum - low) / span) * 255))
    );
    data[i] = stretched;
    data[i + 1] = stretched;
    data[i + 2] = stretched;
  }

  ctx.putImageData(imageData, 0, 0);
  return { canvas, width, height };
}

/**
 * Runs client-side Tesseract.js OCR across both Teacher Key and Student Sheet
 * using a single shared worker to extract question numbers, headers, and option texts.
 */
export async function extractSheetAnchorsClient(
  teacherImages: string[],
  studentImages: string[]
): Promise<{
  teacherAnchors: QuestionAnchor[];
  studentAnchors: QuestionAnchor[];
}> {
  if (teacherImages.length === 0 && studentImages.length === 0) {
    return { teacherAnchors: [], studentAnchors: [] };
  }

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");

  const runOnImages = async (images: string[]): Promise<QuestionAnchor[]> => {
    const anchors: QuestionAnchor[] = [];
    for (let pageIndex = 0; pageIndex < images.length; pageIndex++) {
      const { canvas, width, height } = await buildContrastCanvasForOcr(
        images[pageIndex]
      );
      const result = await worker.recognize(canvas, {}, { blocks: true });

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

      anchors.push(...parsePageQuestionAnchors(ocrLines, pageIndex));
    }
    return anchors;
  };

  try {
    const teacherAnchors = await runOnImages(teacherImages);
    const studentAnchors = await runOnImages(studentImages);
    return { teacherAnchors, studentAnchors };
  } finally {
    await worker.terminate();
  }
}

export async function extractStudentAnchorsClient(
  studentImages: string[]
): Promise<QuestionAnchor[]> {
  const { studentAnchors } = await extractSheetAnchorsClient([], studentImages);
  return studentAnchors;
}

/**
 * Formats extracted OCR option text into a compact prompt hint so the VLM
 * avoids misreading blurry camera option letters (A vs B vs C).
 */
export function formatAnchorsForPrompt(anchors: QuestionAnchor[]): string {
  if (anchors.length === 0) return "";
  const sorted = anchors
    .slice()
    .sort((a, b) => a.questionNumber - b.questionNumber);

  const lines: string[] = [];
  for (const a of sorted) {
    const opts = Object.entries(a.optionTexts);
    if (opts.length === 0) continue;
    const summary = opts
      .sort(([k1], [k2]) => k1.localeCompare(k2))
      .map(([letter, text]) => `${letter}="${text}"`)
      .join(" | ");
    lines.push(`P${a.pageIndex} Q${a.questionNumber}: ${summary}`);
  }
  return lines.join("\n").slice(0, 5500);
}

/**
 * Snaps graded questions to deterministic question header bounding boxes
 * (`1.`, `2.`, ...) so marks align cleanly in front of each question.
 * Interpolates between neighbors if OCR missed an isolated question.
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

    return {
      q: {
        ...q,
        pageIndex: anchor.pageIndex,
        box_2d: anchor.headerBox,
        anchored: true,
      },
      anchored: true,
    };
  });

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
        (prevAnchored.box_2d[0] + nextAnchored.box_2d[0]) / 2
      );
      return {
        ...item.q,
        pageIndex: prevAnchored.pageIndex,
        box_2d: [
          Math.max(10, y0),
          prevAnchored.box_2d[1],
          Math.min(980, y0 + 20),
          prevAnchored.box_2d[3],
        ],
        anchored: true,
      };
    }

    if (prevAnchored) {
      const y0 = Math.min(940, prevAnchored.box_2d[2] + 64);
      return {
        ...item.q,
        pageIndex: prevAnchored.pageIndex,
        box_2d: [
          y0,
          prevAnchored.box_2d[1],
          Math.min(980, y0 + 20),
          prevAnchored.box_2d[3],
        ],
        anchored: true,
      };
    }

    if (nextAnchored) {
      const y0 = Math.max(20, nextAnchored.box_2d[0] - 80);
      return {
        ...item.q,
        pageIndex: nextAnchored.pageIndex,
        box_2d: [
          y0,
          nextAnchored.box_2d[1],
          Math.min(980, y0 + 20),
          nextAnchored.box_2d[3],
        ],
        anchored: true,
      };
    }

    return item.q;
  });
}
