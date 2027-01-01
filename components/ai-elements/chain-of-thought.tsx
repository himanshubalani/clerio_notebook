"use client";

import * as React from "react";
import { BookOpenIcon, GlobeIcon, SearchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { ClerioUIMessage } from "@/features/ai/types";

type Props = {
  message: ClerioUIMessage;
  isStreaming: boolean;
};

type ToolPart = Extract<
  ClerioUIMessage["parts"][number],
  { type: "tool-webSearch" }
>;

/**
 * Collapsible research trace for an assistant message: notebook RAG steps
 * (streamed as `data-step` parts) plus Tavily `webSearch` tool calls.
 * Auto-expands while research is running and collapses once the answer
 * starts streaming, keeping a "Researched in N steps" summary afterwards.
 */
export function ChatChainOfThought({ message, isStreaming }: Props) {
  const [open, setOpen] = React.useState<boolean>();

  const ragSteps = message.parts.filter(
    (part): part is Extract<ClerioUIMessage["parts"][number], { type: "data-step" }> =>
      part.type === "data-step"
  );
  const webSearchParts = message.parts.filter(
    (part): part is ToolPart => part.type === "tool-webSearch"
  );
  const hasText = message.parts.some(
    (part) => part.type === "text" && part.text.length > 0
  );

  const totalSteps = ragSteps.length + webSearchParts.length;
  if (totalSteps === 0) return null;

  const isRunning =
    isStreaming &&
    (!hasText ||
      ragSteps.some((step) => step.data.status === "running") ||
      webSearchParts.some(
        (part) =>
          part.state === "input-streaming" || part.state === "input-available"
      ));
  const hasError =
    ragSteps.some((step) => step.data.status === "error") ||
    webSearchParts.some((part) => part.state === "output-error");
  const isSearchingWeb = webSearchParts.some(
    (part) =>
      part.state === "input-streaming" || part.state === "input-available"
  );

  const summary = isSearchingWeb
    ? "Searching the web…"
    : isRunning
      ? "Researching…"
      : `Researched in ${totalSteps} ${totalSteps === 1 ? "step" : "steps"}`;

  return (
    <TraceCollapsible open={open ?? isRunning} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine
          status={isRunning ? "running" : hasError ? "error" : undefined}
        >
          <TraceIcon>
            {isSearchingWeb ? <GlobeIcon /> : <SearchIcon />}
          </TraceIcon>
          <TraceTitle>{summary}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent keepMounted>
        <Trace>
          {/* Notebook RAG retrieval steps */}
          {ragSteps.map((step) => (
            <TraceLine
              key={step.id ?? step.data.id}
              status={
                step.data.status === "running"
                  ? "running"
                  : step.data.status === "error"
                    ? "error"
                    : undefined
              }
            >
              <TraceIcon>
                <BookOpenIcon />
              </TraceIcon>
              <div className="flex flex-col gap-1">
                <TraceTitle className="whitespace-normal">
                  {step.data.label}
                </TraceTitle>
                {step.data.description && (
                  <p className="text-xs text-muted-foreground">
                    {step.data.description}
                  </p>
                )}
                {step.data.results?.length ? (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {step.data.results.map((result) => (
                      <Badge
                        key={result.title}
                        variant="secondary"
                        className="text-[11px]"
                      >
                        {result.title}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            </TraceLine>
          ))}

          {/* Tavily web search tool calls */}
          {webSearchParts.map((part) => {
            const running =
              part.state === "input-streaming" || part.state === "input-available";
            const errored = part.state === "output-error";
            const query = part.input?.query;
            const results =
              part.state === "output-available"
                ? (part.output?.results ?? [])
                : [];

            return (
              <TraceLine
                key={part.toolCallId}
                status={running ? "running" : errored ? "error" : undefined}
              >
                <TraceIcon>
                  <GlobeIcon />
                </TraceIcon>
                <div className="flex flex-col gap-1">
                  <TraceTitle className="whitespace-normal">
                    {running
                      ? `Searching web${query ? ` for “${query}”` : "…"}`
                      : errored
                        ? "Web search failed"
                        : `Searched web for “${query}” (${results.length} results)`}
                  </TraceTitle>
                  {results.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {results.map((result) => {
                        let hostname = result.url;
                        try {
                          hostname = new URL(result.url).hostname.replace(
                            /^www\./,
                            ""
                          );
                        } catch {
                          // Keep the raw URL as the badge label.
                        }
                        return (
                          <a
                            key={result.url}
                            href={result.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Badge
                              variant="outline"
                              className="text-[11px] hover:bg-muted"
                            >
                              {hostname}
                            </Badge>
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              </TraceLine>
            );
          })}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
