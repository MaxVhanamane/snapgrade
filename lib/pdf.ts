"use client";

const MAX_IMAGE_DIMENSION = 1600;
const JPEG_QUALITY = 0.86;
const MAX_PDF_PAGES = 10;

async function fileImageToDataUrl(file: File): Promise<string> {
  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let objectUrl: string | null = null;

  try {
    let naturalW = 0;
    let naturalH = 0;

    if (typeof createImageBitmap === "function") {
      try {
        bitmap = await createImageBitmap(file, {
          imageOrientation: "from-image",
        });
        naturalW = bitmap.width;
        naturalH = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      objectUrl = URL.createObjectURL(file);
      fallbackImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () =>
          reject(
            new Error(
              `Could not decode image "${file.name}". If using HEIC/RAW, try JPG or PNG.`
            )
          );
        el.src = objectUrl!;
      });
      naturalW = fallbackImg.naturalWidth || fallbackImg.width;
      naturalH = fallbackImg.naturalHeight || fallbackImg.height;
    }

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

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    } else if (fallbackImg) {
      ctx.drawImage(fallbackImg, 0, 0, targetW, targetH);
    }

    return canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  } finally {
    bitmap?.close();
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function pdfFileToDataUrls(file: File): Promise<string[]> {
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

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      viewport,
    }).promise;

    pages.push(canvas.toDataURL("image/jpeg", JPEG_QUALITY));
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

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i;

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT_RE.test(file.name);
}

export function isSupportedUpload(file: File): boolean {
  return isPdfFile(file) || isImageFile(file);
}

export async function convertFileToPngDataUrls(file: File): Promise<string[]> {
  if (isPdfFile(file)) {
    return pdfFileToDataUrls(file);
  }
  if (isImageFile(file)) {
    const imgDataUrl = await fileImageToDataUrl(file);
    return [imgDataUrl];
  }
  throw new Error(
    `Unsupported file type "${file.type || file.name}". Upload a PNG/JPG/WEBP photo or PDF.`
  );
}
