//clerio_notebook\features\notebook\components\citation-viewer.tsx
"use client";

import { XIcon, ExternalLinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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

function extractVideoId(value: string): string | null {
  if (!value) return null;

  const trimmed = value.trim();

  // Already looks like a YouTube video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);

    // youtube.com/watch?v=...
    if (url.hostname.includes("youtube.com")) {
      const id = url.searchParams.get("v")?.trim();

      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return id;
      }
    }

    // youtu.be/VIDEO_ID
    if (url.hostname === "youtu.be") {
      const id = url.pathname.slice(1).split("/")[0]?.trim();

      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return id;
      }
    }
  } catch {
    // Not a URL
  }

  return null;
}

export function CitationViewer({
  citation,
  onClose,
  className,
  conversationId,
}: CitationViewerProps) {
  // Use DB cache to look up the actual URL for this file (public/uploads/...)
  const { data: sources } = useSources(conversationId);
  const matchedSource = sources?.find(s => s.name === citation.sourceName);

  const timestampSecs = citation.timestamp ? Number(citation.timestamp) : undefined;
  const formattedTime = timestampSecs != null && !Number.isNaN(timestampSecs) ? formatTimestamp(timestampSecs) : citation.timestamp || undefined;

  const renderViewer = () => {
    if (citation.type === "pdf") {
      const page = citation.page && citation.page !== "" ? Number(citation.page) : 1;
      const fileUrl = matchedSource?.url ?? `/uploads/${encodeURIComponent(citation.sourceName)}`;

      return (
        <div className="w-full h-full overflow-auto flex justify-center bg-zinc-100 dark:bg-zinc-800">
          <Document
            file={fileUrl}
            loading={<div className="p-6 text-sm text-muted-foreground">Loading PDF…</div>}
            error={<div className="p-6 text-sm text-destructive">Failed to load PDF.</div>}
          >
            <Page pageNumber={page} renderTextLayer renderAnnotationLayer />
          </Document>
        </div>
      );
    }

    if (citation.type === "youtube") {
      const videoId = citation.videoId;

      if (!videoId) {
        console.warn("YOUTUBE CITATION: Missing videoId", {
          sourceName: citation.sourceName,
          videoId: citation.videoId,
          timestamp: citation.timestamp,
        });
        return (
          <div className="p-6 text-sm text-destructive">
            Invalid YouTube video ID.
          </div>
        );
      }

      console.log("YOUTUBE CITATION:", {
        sourceName: citation.sourceName,
        videoId: citation.videoId,
        timestamp: citation.timestamp,
      });

      const embedUrl = new URL(
        `https://www.youtube.com/embed/${videoId}`
      );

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
            <a href={citation.sourceName} target="_blank" rel="noopener noreferrer">Open in new tab</a>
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
      <div className="flex items-center justify-between p-4 border-b bg-background shrink-0">
        <div className="min-w-0">
          <h3 className="font-medium text-sm truncate">{citation.sourceName}</h3>
          <p className="text-xs text-muted-foreground">
            {citation.type === "pdf" && citation.page ? `Page ${citation.page}` : formattedTime ? `Timestamp: ${formattedTime}` : citation.type}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {citation.type === "pdf" && (
            (() => {
              const page = citation.page && citation.page !== "" ? citation.page : "1";
              const fileUrl = matchedSource?.url ?? `/uploads/${encodeURIComponent(citation.sourceName)}`;
              return (
                <Button variant="ghost" size="icon-sm">
                  <a href={`${fileUrl}#page=${page}`} target="_blank" rel="noopener noreferrer" title={`Open ${citation.sourceName} page ${page} in new tab`}>
                    <ExternalLinkIcon size={16} />
                  </a>
                </Button>
              );
            })()
          )}

          {citation.type === "youtube" && citation.videoId && (
            <Button variant="ghost" size="icon-sm">
              <a
                href={
                  timestampSecs != null && !Number.isNaN(timestampSecs)
                    ? `https://www.youtube.com/watch?v=${citation.videoId}&t=${timestampSecs}s`
                    : `https://www.youtube.com/watch?v=${citation.videoId}`
                }
                target="_blank"
                rel="noopener noreferrer"
                title={`Open ${citation.sourceName} at ${
                  formattedTime ?? "start"
                } in YouTube`}
              >
                <ExternalLinkIcon size={16} />
              </a>
            </Button>
          )}

          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close citation panel">
            <XIcon size={16} />
          </Button>
        </div>
      </div>

      <div className="flex-1 bg-zinc-50 dark:bg-zinc-900 overflow-hidden">
        {renderViewer()}
      </div>

      {citation.rawText && (
        <div className="h-[30%] min-h-[120px] p-4 overflow-y-auto border-t bg-background text-sm">
          <p className="mb-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            Extracted Segment
          </p>
          <p className="text-sm leading-relaxed italic text-foreground/80">
            &ldquo;
            {citation.rawText.replace(/\[\[Source:.*?\]\]/g, "").trim()}
            &rdquo;
          </p>
        </div>
      )}
    </div>
  );
}
