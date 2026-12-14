"use client";

const MAX_IMAGE_DIMENSION = 2200;
const MAX_PDF_PAGES = 10;

async function fileImageToPngDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error(`Could not decode image "${file.name}".`));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (!naturalW || !naturalH) {
      throw new Error(`Image "${file.name}" has zero dimensions.`);
    }

    const scale = Math.min(
      1,
      MAX_IMAGE_DIMENSION / Math.max(naturalW, naturalH)
    );
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not initialize 2D canvas context.");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function pdfFileToPngDataUrls(file: File): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  if (pdf.numPages === 0) {
    throw new Error(`PDF "${file.name}" contains no pages.`);
  }

  const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const desiredScale = 2.0;
    const maxScale =
      MAX_IMAGE_DIMENSION /
      Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(desiredScale, maxScale);
    const viewport = page.getViewport({ scale: Math.max(1, scale) });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not initialize 2D canvas context for PDF rendering.");
    }

    // Paint crisp white paper background before rendering PDF page
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      viewport,
    }).promise;

    pages.push(canvas.toDataURL("image/png"));
    page.cleanup();
  }

  await pdf.cleanup();
  await loadingTask.destroy();
  return pages;
}

export function isPdfFile(file: File): boolean {
  return (
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf")
  );
}

export function isSupportedUpload(file: File): boolean {
  return isPdfFile(file) || file.type.startsWith("image/");
}

export async function convertFileToPngDataUrls(file: File): Promise<string[]> {
  if (isPdfFile(file)) {
    return pdfFileToPngDataUrls(file);
  }
  if (file.type.startsWith("image/")) {
    const png = await fileImageToPngDataUrl(file);
    return [png];
  }
  throw new Error(
    `Unsupported file type "${file.type || file.name}". Upload a PNG/JPG/WEBP photo or PDF.`
  );
}
