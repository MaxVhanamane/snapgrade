"use client";

export interface DemoSheetBundle {
  teacherImages: string[];
  studentImages: string[];
  teacherName: string;
  studentName: string;
}

type OptionLetter = "A" | "B" | "C" | "D";

interface RowSpec {
  q: number;
  ticks: OptionLetter[];
  crossedOut?: OptionLetter;
}

const OPTIONS: OptionLetter[] = ["A", "B", "C", "D"];

function drawCheckmark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 12, cy + 2);
  ctx.lineTo(cx - 3, cy + 12);
  ctx.lineTo(cx + 15, cy - 11);
  ctx.stroke();
  ctx.restore();
}

function drawScratchOut(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy - 10);
  ctx.lineTo(cx + 14, cy + 10);
  ctx.moveTo(cx + 14, cy - 10);
  ctx.lineTo(cx - 14, cy + 10);
  ctx.stroke();
  ctx.restore();
}

function renderMcqSheet(options: {
  title: string;
  subtitle: string;
  badgeText: string;
  badgeColor: string;
  tickColor: string;
  rows: RowSpec[];
}): string {
  const width = 1100;
  const height = 1480;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not create demo sheet canvas.");
  }

  // Paper background
  ctx.fillStyle = "#fafafa";
  ctx.fillRect(0, 0, width, height);

  // Subtle paper frame
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 3;
  ctx.strokeRect(36, 36, width - 72, height - 72);

  // Header area
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 36px system-ui, -apple-system, sans-serif";
  ctx.fillText(options.title, 76, 112);

  ctx.fillStyle = "#475569";
  ctx.font = "22px system-ui, -apple-system, sans-serif";
  ctx.fillText(options.subtitle, 76, 152);

  // Role badge on top left/mid (keep top-right open for score stamp on student sheet)
  ctx.fillStyle = options.badgeColor;
  ctx.fillRect(76, 174, 240, 38);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 18px system-ui, -apple-system, sans-serif";
  ctx.fillText(options.badgeText, 94, 199);

  // Divider
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(76, 236);
  ctx.lineTo(width - 76, 236);
  ctx.stroke();

  // Column header
  ctx.fillStyle = "#334155";
  ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
  ctx.fillText("Question", 84, 282);
  ctx.fillText("Mark the correct option", 280, 282);

  // Rows
  const startY = 335;
  const rowStep = 104;
  const optionStartX = 310;
  const optionGap = 165;

  options.rows.forEach((row, index) => {
    const y = startY + index * rowStep;

    // Alternating subtle row tint
    if (index % 2 === 0) {
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(76, y - 42, width - 152, 82);
    }

    // Question number
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(`Q${row.q}.`, 96, y + 8);

    OPTIONS.forEach((letter, optIdx) => {
      const boxX = optionStartX + optIdx * optionGap;
      const boxY = y - 24;
      const boxW = 48;
      const boxH = 48;

      // Option box
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(boxX, boxY, boxW, boxH);

      // Option letter
      ctx.fillStyle = "#1e293b";
      ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
      ctx.fillText(letter, boxX - 34, y + 8);

      if (row.ticks.includes(letter)) {
        drawCheckmark(ctx, boxX + boxW / 2, boxY + boxH / 2, options.tickColor);
      }
      if (row.crossedOut === letter) {
        drawScratchOut(ctx, boxX + boxW / 2, boxY + boxH / 2, "#334155");
      }
    });
  });

  // Footer note
  ctx.fillStyle = "#64748b";
  ctx.font = "16px system-ui, -apple-system, sans-serif";
  ctx.fillText(
    "SnapGrade Sample MCQ Sheet — 10 Questions (Options A–D)",
    76,
    height - 64
  );

  return canvas.toDataURL("image/png");
}

export function generateDemoSheets(): DemoSheetBundle {
  const teacherRows: RowSpec[] = [
    { q: 1, ticks: ["B"] },
    { q: 2, ticks: ["D"] },
    { q: 3, ticks: ["A"] },
    { q: 4, ticks: ["C"] },
    { q: 5, ticks: ["B"] },
    { q: 6, ticks: ["A"] },
    { q: 7, ticks: ["D"] },
    { q: 8, ticks: ["C"] },
    { q: 9, ticks: ["B"] },
    { q: 10, ticks: ["D"] },
  ];

  const studentRows: RowSpec[] = [
    { q: 1, ticks: ["B"] }, // Correct
    { q: 2, ticks: ["D"] }, // Correct
    { q: 3, ticks: ["C"] }, // Wrong (key A)
    { q: 4, ticks: ["C"] }, // Correct
    { q: 5, ticks: ["B"] }, // Correct
    { q: 6, ticks: ["A"] }, // Correct
    { q: 7, ticks: ["A"] }, // Wrong (key D)
    { q: 8, ticks: [] }, // Unanswered
    { q: 9, ticks: ["B", "C"] }, // Ambiguous (two ticks)
    { q: 10, ticks: ["D"] }, // Correct
  ];

  const teacherImage = renderMcqSheet({
    title: "QUIZ #4 — GENERAL SCIENCE",
    subtitle: "Instructor Master Key  |  Section A",
    badgeText: "TEACHER ANSWER KEY",
    badgeColor: "#15803d",
    tickColor: "#16a34a",
    rows: teacherRows,
  });

  const studentImage = renderMcqSheet({
    title: "QUIZ #4 — GENERAL SCIENCE",
    subtitle: "Student: Alex Rivera  |  ID: 2048",
    badgeText: "STUDENT RESPONSE SHEET",
    badgeColor: "#1d4ed8",
    tickColor: "#0f172a",
    rows: studentRows,
  });

  return {
    teacherImages: [teacherImage],
    studentImages: [studentImage],
    teacherName: "demo-teacher-key.png",
    studentName: "demo-student-sheet.png",
  };
}
