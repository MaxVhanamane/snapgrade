"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

interface ImagePreviewDialogProps {
  open: boolean;
  images: string[];
  title: string;
  initialIndex?: number;
  pageLabels?: string[];
  onClose: () => void;
}

export function ImagePreviewDialog({
  open,
  images,
  title,
  initialIndex = 0,
  pageLabels,
  onClose,
}: ImagePreviewDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, Math.min(images.length - 1, initialIndex))
  );
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && images.length > 0) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, images.length]);

  const safeIndex = Math.max(0, Math.min(images.length - 1, currentIndex));
  const currentImage = images[safeIndex];
  const currentLabel = pageLabels?.[safeIndex];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (images.length <= 1) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setCurrentIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setCurrentIndex((prev) => Math.min(images.length - 1, prev + 1));
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="fullscreen-preview-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
      className="m-auto h-[94dvh] w-[96dvw] max-w-6xl rounded-xl border border-[#262626] bg-[#0a0a0a] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/85 backdrop:backdrop-blur-xs open:flex open:flex-col"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1a1a1a] bg-[#101010] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2
            id="fullscreen-preview-title"
            className="truncate text-sm font-semibold text-zinc-100 sm:text-base"
          >
            {title}
          </h2>
          {images.length > 0 && (
            <Badge
              variant="secondary"
              className="shrink-0 border border-[#262626] bg-[#171717] font-mono text-xs text-zinc-200"
            >
              Page {safeIndex + 1} / {images.length}
            </Badge>
          )}
          {currentLabel && (
            <span className="hidden truncate text-xs text-zinc-400 sm:inline">
              ({currentLabel})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setZoomed((z) => !z)}
            className="min-h-11 border-[#262626] bg-[#161616] px-3 text-xs text-zinc-100 hover:bg-[#202020]"
          >
            {zoomed ? (
              <>
                <Minimize2 className="size-4" aria-hidden="true" />
                Fit Screen
              </>
            ) : (
              <>
                <Maximize2 className="size-4" aria-hidden="true" />
                Zoom 100%
              </>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            aria-label="Close fullscreen image preview"
            className="min-h-11 min-w-11 border border-[#262626] bg-[#161616] px-3 text-zinc-100 hover:bg-[#242424]"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Image Viewport */}
      <div className="flex flex-1 items-center justify-center overflow-auto bg-[#050505] p-3 sm:p-6">
        {currentImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={currentImage}
            alt={`${title} — Page ${safeIndex + 1}`}
            onClick={() => setZoomed((z) => !z)}
            className={cn(
              "block rounded-lg border border-[#1a1a1a] bg-white shadow-lg transition-all cursor-zoom-in",
              zoomed
                ? "max-w-none w-auto h-auto cursor-zoom-out"
                : "max-h-full max-w-full w-auto h-auto object-contain"
            )}
          />
        )}
      </div>

      {/* Multi-page Bottom Pager */}
      {images.length > 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-[#1a1a1a] bg-[#101010] px-4 py-3">
          <Button
            type="button"
            variant="outline"
            disabled={safeIndex === 0}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            className="min-h-11 border-[#262626] bg-[#161616] px-4 text-xs text-zinc-100 hover:bg-[#202020]"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Previous
          </Button>

          <span className="font-mono text-xs text-zinc-400">
            {safeIndex + 1} of {images.length}
          </span>

          <Button
            type="button"
            variant="outline"
            disabled={safeIndex === images.length - 1}
            onClick={() =>
              setCurrentIndex((i) => Math.min(images.length - 1, i + 1))
            }
            className="min-h-11 border-[#262626] bg-[#161616] px-4 text-xs text-zinc-100 hover:bg-[#202020]"
          >
            Next
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}
    </dialog>
  );
}
