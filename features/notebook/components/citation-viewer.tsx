"use client";

import { useState, useEffect } from "react";
import {
  XIcon,
  ExternalLinkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileTextIcon,
  GlobeIcon,
  FileIcon,
} from "lucide-react";
import { SiYoutube } from "react-icons/si";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ParsedCitation } from "@/features/conversation/components/chat-messages";
import { useSources } from "@/features/sources/hooks/use-sources";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

type CitationViewerProps = {
  citation: ParsedCitation;
  onClose: () => void;
  className?: string;
  conversationId: string;
};

function formatTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function SourceTypeIcon({ type }: { type: ParsedCitation["type"] }) {
  const cls = "size-4 text-muted-foreground shrink-0";
  if (type === "pdf") return <FileTextIcon className={cls} />;
  if (type === "youtube") return <SiYoutube className={cls} color="#FF0000" />;
  if (type === "website") return <GlobeIcon className={cls} />;
  return <FileIcon className={cls} />;
}

export function CitationViewer({
  citation,
  onClose,
  className,
  conversationId,
}: CitationViewerProps) {
  const { data: sources } = useSources(conversationId);
  const matchedSource = sources?.find((s) => s.name === citation.sourceName);

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [pageInput, setPageInput] = useState<string>("1");
  const [editingPage, setEditingPage] = useState(false);

  useEffect(() => {
    if (citation.type === "pdf") {
      const p = citation.page && citation.page !== "" ? Number(citation.page) : 1;
      setCurrentPage(p);
      setPageInput(String(p));
    }
  }, [citation]);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  function onDocumentLoadSuccess({ numPages }: { numPages: number }) {
    setNumPages(numPages);
  }

  function commitPageInput() {
    const parsed = Number(pageInput);
    if (Number.isFinite(parsed) && parsed >= 1) {
      const clamped = numPages ? Math.min(parsed, numPages) : parsed;
      setCurrentPage(clamped);
    } else {
      setPageInput(String(currentPage));
    }
    setEditingPage(false);
  }

  const timestampSecs = citation.timestamp ? Number(citation.timestamp) : undefined;
  const formattedTime =
    timestampSecs != null && !Number.isNaN(timestampSecs)
      ? formatTimestamp(timestampSecs)
      : citation.timestamp || undefined;

  const fileUrl =
    citation.type === "pdf"
      ? matchedSource?.url ?? `/uploads/${encodeURIComponent(citation.sourceName)}`
      : undefined;

  const externalHref =
    citation.type === "pdf"
      ? `${fileUrl}#page=${currentPage}`
      : citation.type === "youtube" && citation.videoId
      ? timestampSecs != null && !Number.isNaN(timestampSecs)
        ? `https://www.youtube.com/watch?v=${citation.videoId}&t=${timestampSecs}s`
        : `https://www.youtube.com/watch?v=${citation.videoId}`
      : citation.type === "website"
      ? citation.sourceName
      : undefined;

  const renderViewer = () => {
    if (citation.type === "pdf" && fileUrl) {
      return (
        <div className="w-full h-full overflow-auto flex justify-center bg-zinc-100 dark:bg-zinc-800 p-2">
          <Document
            file={fileUrl}
            onLoadSuccess={onDocumentLoadSuccess}
            loading={<div className="p-6 text-sm text-muted-foreground">Loading PDF…</div>}
            error={<div className="p-6 text-sm text-destructive">Failed to load PDF.</div>}
          >
            <Page pageNumber={currentPage} renderTextLayer renderAnnotationLayer />
          </Document>
        </div>
      );
    }

    if (citation.type === "youtube") {
      const videoId = citation.videoId;
      if (!videoId) {
        return <div className="p-6 text-sm text-destructive">Invalid YouTube video ID.</div>;
      }
      const embedUrl = new URL(`https://www.youtube.com/embed/${videoId}`);
      if (timestampSecs != null && !Number.isNaN(timestampSecs)) {
        embedUrl.searchParams.set("start", String(timestampSecs));
      }
      return (
        <iframe
          src={embedUrl.toString()}
          className="w-full aspect-video"
          title={citation.sourceName}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      );
    }

    if (citation.type === "website") {
      return (
        <div className="flex flex-col items-center justify-center gap-4 p-6 text-center h-full">
          <ExternalLinkIcon className="size-10 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Open the website in a new tab to view the content.</p>
          <Button variant="outline" size="sm">
            <a href={citation.sourceName} target="_blank" rel="noopener noreferrer">
              Open in new tab
            </a>
          </Button>
        </div>
      );
    }

    return (
      <div className="p-4 text-sm whitespace-pre-wrap text-foreground leading-relaxed overflow-y-auto h-full">
        {citation.rawText}
      </div>
    );
  };

  return (
    <div className={cn("flex flex-col h-full", className)}>
      {/* Unified header: identity + page controls + actions, one row */}
      <div className="flex items-center gap-3 px-3 py-2 border-b bg-background shrink-0">
        <SourceTypeIcon type={citation.type} />

        <div className="min-w-0 flex-1">
          <h3 className="font-medium text-sm truncate leading-tight">{citation.sourceName}</h3>
          {citation.type !== "pdf" && (
            <p className="text-xs text-muted-foreground leading-tight">
              {formattedTime ? `Timestamp ${formattedTime}` : citation.type}
            </p>
          )}
        </div>

        {citation.type === "pdf" && (
          <div className="flex items-center gap-1 shrink-0">
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeftIcon size={14} />
            </Button>

            {editingPage ? (
              <Input
                autoFocus
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={commitPageInput}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitPageInput();
                  if (e.key === "Escape") {
                    setPageInput(String(currentPage));
                    setEditingPage(false);
                  }
                }}
                className="h-7 w-12 text-xs text-center px-1"
              />
            ) : (
              <button
                onClick={() => setEditingPage(true)}
                className="text-xs font-medium tabular-nums px-1.5 h-7 rounded hover:bg-muted transition-colors"
                title="Click to jump to a page"
              >
                {currentPage} / {numPages ?? "–"}
              </button>
            )}

            <Button
              variant="ghost"
              size="icon-sm"
              className="h-7 w-7"
              disabled={numPages === null || currentPage >= numPages}
              onClick={() => setCurrentPage((p) => Math.min(numPages || p + 1, p + 1))}
              aria-label="Next page"
            >
              <ChevronRightIcon size={14} />
            </Button>
          </div>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {externalHref && (
            <Button variant="ghost" size="icon-sm" className="h-7 w-7">
              <a
                href={externalHref}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${citation.sourceName} in new tab`}
              >
                <ExternalLinkIcon size={16} />
              </a>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7"
            onClick={onClose}
            aria-label="Close citation panel"
          >
            <XIcon size={16} />
          </Button>
        </div>
      </div>

      <div className="flex-1 bg-zinc-50 dark:bg-zinc-900 overflow-hidden">{renderViewer()}</div>

      {citation.rawText && (
        <div className="h-[20%] min-h-[80px] p-4 overflow-y-auto border-t bg-background text-sm">
          <p className="mb-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Extracted Segment
          </p>
          <p className="text-sm leading-relaxed italic text-foreground/80">
            &ldquo;{citation.rawText.replace(/\[\[Source:.*?\]\]/g, "").trim()}&rdquo;
          </p>
        </div>
      )}
    </div>
  );
}