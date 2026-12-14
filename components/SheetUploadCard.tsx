"use client";

import { useId, useRef, useState } from "react";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Expand,
  FileText,
  ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "cn";

export interface UploadedSheetState {
  images: string[];
  pageLabels: string[];
  fileName: string;
  isPdf: boolean;
}

interface SheetUploadCardProps {
  title: string;
  description: string;
  sheet: UploadedSheetState | null;
  isConverting: boolean;
  disabled?: boolean;
  onFilesSelected: (files: File[], mode: "replace" | "append") => void;
  onRemovePage: (pageIndex: number) => void;
  onClear: () => void;
  onOpenFullscreen: (pageIndex: number) => void;
}

export function SheetUploadCard({
  title,
  description,
  sheet,
  isConverting,
  disabled = false,
  onFilesSelected,
  onRemovePage,
  onClear,
  onOpenFullscreen,
}: SheetUploadCardProps) {
  const fileInputId = useId();
  const addFileInputId = useId();
  const cameraInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addFileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);

  const pageCount = sheet?.images.length ?? 0;

  const handleFiles = (files: FileList | null, mode: "replace" | "append") => {
    if (!files || files.length === 0 || disabled || isConverting) return;
    if (mode === "replace") {
      setCurrentPage(0);
    }
    onFilesSelected(Array.from(files), mode);
  };

  const safeIndex = Math.max(0, Math.min(pageCount - 1, currentPage));
  const activeImage = sheet?.images[safeIndex];
  const activeLabel = sheet?.pageLabels[safeIndex] ?? sheet?.fileName ?? "";

  return (
    <Card className="border border-[#1a1a1a] bg-[#101010] shadow-none ring-0">
      <CardHeader className="border-b border-[#1a1a1a] pb-4">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-zinc-100">
            <FileText className="size-4 shrink-0 text-zinc-400" aria-hidden="true" />
            <span className="truncate">{title}</span>
          </CardTitle>
          <CardDescription className="mt-1 text-xs text-zinc-400">
            {description}
          </CardDescription>
        </div>
        {sheet && (
          <CardAction>
            <Badge
              variant="secondary"
              className="border border-[#262626] bg-[#171717] text-zinc-200"
            >
              {sheet.images.length}{" "}
              {sheet.images.length === 1 ? "page" : "pages"}
            </Badge>
          </CardAction>
        )}
      </CardHeader>

      <CardContent className="flex flex-col gap-3 pt-4">
        {/* Replace / initial multi-file picker */}
        <input
          ref={fileInputRef}
          id={fileInputId}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="sr-only"
          disabled={disabled || isConverting}
          onChange={(e) => {
            handleFiles(e.target.files, "replace");
            e.target.value = "";
          }}
        />
        {/* Append additional files / photos */}
        <input
          ref={addFileInputRef}
          id={addFileInputId}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="sr-only"
          disabled={disabled || isConverting}
          onChange={(e) => {
            handleFiles(e.target.files, "append");
            e.target.value = "";
          }}
        />
        {/* Camera capture (appends when pages already exist, otherwise creates) */}
        <input
          ref={cameraInputRef}
          id={cameraInputId}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={disabled || isConverting}
          onChange={(e) => {
            handleFiles(e.target.files, sheet ? "append" : "replace");
            e.target.value = "";
          }}
        />

        {sheet && activeImage ? (
          <div className="flex flex-col gap-3">
            {/* Clickable preview that opens fullscreen modal */}
            <div className="relative">
              <button
                type="button"
                onClick={() => onOpenFullscreen(safeIndex)}
                aria-label={`Inspect ${title} page ${safeIndex + 1} in fullscreen`}
                className="group relative flex h-56 w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#070707] p-2 transition-colors hover:border-zinc-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={activeImage}
                  alt={`${title} page ${safeIndex + 1} preview (${activeLabel})`}
                  className="block max-h-52 w-auto max-w-full rounded object-contain"
                />
                <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md border border-[#2a2a2a] bg-black/85 px-2 py-1 text-[11px] font-medium text-zinc-200 transition-opacity group-hover:border-zinc-500">
                  <Expand className="size-3" aria-hidden="true" />
                  Inspect
                </span>
              </button>

              {isConverting && (
                <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/75 backdrop-blur-xs">
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                    <Loader2 className="size-4 animate-spin text-emerald-400" aria-hidden="true" />
                    Adding pages...
                  </div>
                </div>
              )}
            </div>

            {/* Multi-page navigation bar */}
            {sheet.images.length > 1 && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[#1a1a1a] bg-[#0c0c0c] p-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={safeIndex === 0 || isConverting}
                  onClick={() => setCurrentPage(Math.max(0, safeIndex - 1))}
                  aria-label={`Previous ${title} page`}
                  className="min-h-11 min-w-11 px-2.5 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  Prev
                </Button>

                <span className="font-mono text-xs font-medium text-zinc-300">
                  Page {safeIndex + 1} of {sheet.images.length}
                </span>

                <Button
                  type="button"
                  variant="ghost"
                  disabled={
                    safeIndex === sheet.images.length - 1 || isConverting
                  }
                  onClick={() =>
                    setCurrentPage(Math.min(sheet.images.length - 1, safeIndex + 1))
                  }
                  aria-label={`Next ${title} page`}
                  className="min-h-11 min-w-11 px-2.5 text-xs text-zinc-200 hover:bg-[#1a1a1a]"
                >
                  Next
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            )}

            {/* Filename + Multi-image controls */}
            <div className="flex flex-col gap-2">
              <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-zinc-400">
                <div className="flex min-w-0 items-center gap-2">
                  <ImageIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate" title={activeLabel}>
                    {activeLabel}
                  </span>
                </div>
                {sheet.images.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemovePage(safeIndex)}
                    disabled={disabled || isConverting}
                    className="shrink-0 text-xs text-zinc-500 underline-offset-2 hover:text-red-300 hover:underline"
                  >
                    Remove page
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => addFileInputRef.current?.click()}
                  disabled={disabled || isConverting || sheet.images.length >= 10}
                  className="min-h-11 flex-1 sm:flex-initial border-[#262626] bg-[#141414] px-3 text-xs text-zinc-100 hover:bg-[#1c1c1c]"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add Pages
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={disabled || isConverting || sheet.images.length >= 10}
                  className="min-h-11 flex-1 sm:flex-initial border-[#262626] bg-[#141414] px-3 text-xs text-zinc-100 hover:bg-[#1c1c1c]"
                >
                  <Camera className="size-3.5" aria-hidden="true" />
                  Add Photo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={disabled || isConverting}
                  className="min-h-11 border-[#262626] bg-[#141414] px-3 text-xs text-zinc-300 hover:bg-[#1c1c1c]"
                >
                  <Upload className="size-3.5" aria-hidden="true" />
                  Replace
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={onClear}
                  disabled={disabled || isConverting}
                  aria-label={`Clear ${title}`}
                  className="min-h-11 px-3 text-xs text-zinc-400 hover:bg-red-950/30 hover:text-red-300"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Clear
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!disabled && !isConverting) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFiles(e.dataTransfer.files, "replace");
            }}
            className={cn(
              "flex min-h-56 flex-col items-center justify-center gap-4 rounded-lg border border-dashed p-4 text-center transition-colors",
              isDragging
                ? "border-emerald-500/70 bg-emerald-950/10"
                : "border-[#262626] bg-[#0c0c0c] hover:border-zinc-700"
            )}
          >
            {isConverting ? (
              <div className="flex flex-col items-center gap-2 text-zinc-300">
                <Loader2 className="size-6 animate-spin text-emerald-400" aria-hidden="true" />
                <p className="text-sm font-medium">Processing files...</p>
                <p className="text-xs text-zinc-500">
                  Converting pages to high-resolution PNG
                </p>
              </div>
            ) : (
              <>
                <div className="flex size-11 items-center justify-center rounded-full border border-[#222222] bg-[#141414] text-zinc-300">
                  <Upload className="size-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium text-zinc-200">
                    Drop images or PDFs here
                  </p>
                  <p className="text-xs text-zinc-500">
                    Select one or multiple PNG, JPG, WEBP photos, or PDFs (up to
                    10 pages)
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={disabled}
                    className="min-h-11 flex-1 sm:flex-initial border-[#2a2a2a] bg-[#161616] px-4 text-xs font-medium text-zinc-100 hover:bg-[#202020]"
                  >
                    <Upload className="size-4" aria-hidden="true" />
                    Upload Files
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => cameraInputRef.current?.click()}
                    disabled={disabled}
                    className="min-h-11 flex-1 sm:flex-initial border-[#2a2a2a] bg-[#161616] px-4 text-xs font-medium text-zinc-100 hover:bg-[#202020]"
                  >
                    <Camera className="size-4" aria-hidden="true" />
                    Take Photo
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
