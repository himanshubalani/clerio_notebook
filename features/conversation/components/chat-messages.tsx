"use client";

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useTransition,
  type ComponentProps,
  type HTMLAttributes,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { type ChatStatus, type UIMessage } from "ai";
import { GitForkIcon, PencilIcon } from "lucide-react";
import { createBranch } from "@/features/conversation/actions/conversation-actions";
import { CopyMessageButton } from "@/components/ui/copy-message";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { Streamdown } from "streamdown";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Loader } from "@/components/ai-elements/loader";
import { ChatChainOfThought } from "@/components/ai-elements/chain-of-thought";
import type { ClerioUIMessage } from "@/features/ai/types";
import type { Element as HastElement } from "hast";

export type ParsedCitation = {
  sourceName: string;
  type: string;
  page: string;
  timestamp: string;
  rawText: string;
  videoId?: string;
  sourceUrl?: string;
};

type ChatMessagesProps = {
  messages: ClerioUIMessage[];
  status: ChatStatus;
  conversationId: string;
  onCitationClick?: (citation: ParsedCitation) => void;
  onEditQuery?: (text: string) => void;
};

/**
 * Holds the (stable) citation click handler so `CitationLink` never needs it
 * as a prop. This keeps the Streamdown `components` map referentially stable
 * across every streamed chunk, preserving its block-level memoization.
 */
const CitationClickContext = createContext<
  (citation: ParsedCitation) => void
>(() => {});

const noopCitationClick = () => {};

const CITATION_REGEX =
  /\[\[Source:\s*(.*?)\s*\|\s*Type:\s*(.*?)\s*\|\s*Page:\s*(.*?)\s*\|\s*Time:\s*(.*?)(?:\s*\|\s*VideoId:\s*(.*?))?(?:\s*\|\s*Url:\s*(.*?))?(?:\s*\|\s*Text:\s*([\s\S]*?))?\]\]/g;

const CITATION_LINK_PREFIX = "https://citation.internal/";
const CITATION_LOADING_PREFIX = "https://citation.loading/";

/**
 * Escapes characters for W3C Scroll To Text Fragment syntax.
 */
function encodeFragmentPart(text: string): string {
  return encodeURIComponent(text).replace(/-/g, "%2D");
}

/**
 * Builds a URL with a "Scroll To Text Fragment" hash (`#:~:text=...`)
 * so browsers scroll to and highlight the matching passage.
 */
export function buildTextFragmentUrl(baseUrl: string, rawText?: string): string {
  if (!baseUrl) return "#";

  let validUrl = baseUrl.trim();
  if (!/^https?:\/\//i.test(validUrl)) {
    validUrl = `https://${validUrl}`;
  }

  if (!rawText) return validUrl;

  const cleaned = rawText
    .replace(/\[\[Source:.*?\]\]/g, "")
    .replace(/[“”"']/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return validUrl;

  const WORD_WINDOW = 4;
  const MAX_INLINE_WORDS = 10;
  const words = cleaned.split(" ");

  const fragmentValue =
    words.length <= MAX_INLINE_WORDS
      ? encodeFragmentPart(cleaned)
      : `${encodeFragmentPart(words.slice(0, WORD_WINDOW).join(" "))},${encodeFragmentPart(
          words.slice(-WORD_WINDOW).join(" ")
        )}`;

  const [urlWithoutHash, existingHash] = validUrl.split("#");
  const hashPrefix = existingHash ? `#${existingHash}` : "#";

  return `${urlWithoutHash}${hashPrefix}:~:text=${fragmentValue}`;
}

/**
 * Replaces closed `[[Source: ...]]` citations with markdown links and, while a
 * message is still streaming, swaps a trailing unclosed citation marker for a
 * compact loading-chip link. Without this, the partially streamed
 * `[[Source: ... | Type: ...` payload renders as raw text (or is blanked),
 * making the prose visibly stall until `]]` arrives and the full pill pops in
 * with a mid-stream layout jump.
 */
function preprocessCitations(text: string, isStreaming: boolean) {
  let output = text;

  if (isStreaming) {
    // Tempered pattern: matches the trailing unclosed marker (an unclosed
    // `[[Source:` followed by no `]]` before end-of-text) without touching
    // earlier, complete citations.
    output = output.replace(
      /\[\[Source:(?:(?!\]\])[\s\S])*$/,
      `[•••](${CITATION_LOADING_PREFIX})`
    );
  }

  const regex = new RegExp(CITATION_REGEX.source, "g");

  return output.replace(
    regex,
    (_match, sourceName, type, page, timestamp, videoId, url, rawText) => {
      const payload = encodeURIComponent(
        JSON.stringify({
          sourceName: sourceName?.trim(),
          type: type?.trim(),
          page: page?.trim(),
          timestamp: timestamp?.trim(),
          videoId: videoId?.trim() || undefined,
          sourceUrl: url?.trim() || undefined,
          rawText: rawText?.trim() || undefined,
        })
      );

      return `[${sourceName?.trim() || "Source"}](${CITATION_LINK_PREFIX}${payload})`;
    }
  );
}

/**
 * Citation link renderer. Defined once at module scope and referenced from a
 * stable `components` map so Streamdown's memoized blocks keep their element
 * identity across streamed tokens; only new content causes re-renders.
 */
function CitationLink({
  href,
  children,
  ...props
}: ComponentProps<"a"> & { node?: HastElement }) {
  const onCitationClick = useContext(CitationClickContext);

  if (href?.startsWith(CITATION_LOADING_PREFIX)) {
    // Placeholder shown while a `[[Source: ...]]` payload is still streaming.
    // A pulsing chip occupies roughly the same inline space as the eventual
    // pill, so the sentence reads continuously instead of stalling.
    return (
      <span className="mx-1 inline-flex h-5 items-center rounded-full bg-primary/10 px-2 text-xs text-primary/70 animate-pulse">
        •••
      </span>
    );
  }

  if (href?.startsWith(CITATION_LINK_PREFIX)) {
    const citation: ParsedCitation = JSON.parse(
      decodeURIComponent(href.slice(CITATION_LINK_PREFIX.length))
    );

    const handleClick = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      // Website citations open directly in a new tab with highlighted text
      if (
        citation.type === "website" ||
        citation.sourceUrl ||
        citation.sourceName?.startsWith("http")
      ) {
        const targetUrl =
          citation.sourceUrl ||
          (citation.sourceName?.startsWith("http") ? citation.sourceName : "");

        if (targetUrl) {
          const fullUrl = buildTextFragmentUrl(targetUrl, citation.rawText);
          window.open(fullUrl, "_blank", "noopener,noreferrer");
          return;
        }
      }

      // PDF & YouTube open the side citation viewer
      onCitationClick?.(citation);
    };

    return (
      <button
        type="button"
        onClick={handleClick}
        className="mx-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors cursor-pointer"
      >
        {citation.sourceName}
        {citation.page && citation.page !== "" && (
          <span className="opacity-70">p.{citation.page}</span>
        )}
        {citation.timestamp && citation.timestamp !== "" && (
          <span className="opacity-70">{citation.timestamp}s</span>
        )}
      </button>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline text-primary hover:text-primary/80 transition-colors"
      {...props}
    >
      {children}
    </a>
  );
}

/** Stable components map — never recreated per render. */
const CITATION_COMPONENTS = { a: CitationLink };

export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

export const Message = ({ className, from, ...props }: MessageProps) => (
  <div
    className={cn(
      "group flex w-full max-w-[95%] flex-col gap-2",
      from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
      className
    )}
    {...props}
  />
);

export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

export const MessageContent = ({
  children,
  className,
  ...props
}: MessageContentProps) => (
  <div
    className={cn(
      "is-user:dark flex w-fit min-w-0 max-w-full flex-col gap-2 overflow-hidden text-sm",
      "group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
      "group-[.is-assistant]:text-foreground",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export type MessageActionsProps = ComponentProps<"div">;

export const MessageActions = ({
  className,
  children,
  ...props
}: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
  tooltipOpen?: boolean;
  onTooltipOpenChange?: (open: boolean) => void;
};

export const MessageAction = ({
  tooltip,
  children,
  label,
  variant = "ghost",
  size = "icon-sm",
  tooltipOpen,
  onTooltipOpenChange,
  ...props
}: MessageActionProps) => {
  const button = (
    <Button size={size} type="button" variant={variant} {...props}>
      {children}
      <span className="sr-only">{label || tooltip}</span>
    </Button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <TooltipProvider>
      <Tooltip open={tooltipOpen} onOpenChange={onTooltipOpenChange}>
        <TooltipTrigger render={button} />
        <TooltipContent>
          <p>{tooltip}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

const streamdownPlugins = { cjk, code, math, mermaid };

export type MessageResponseProps = ComponentProps<typeof Streamdown>;

export const MessageResponse = memo(
  ({ className, ...props }: MessageResponseProps) => (
    <Streamdown
      className={cn(
        "size-full [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
        className
      )}
      plugins={streamdownPlugins}
      {...props}
    />
  ),
  (prevProps, nextProps) =>
    prevProps.children === nextProps.children &&
    nextProps.isAnimating === prevProps.isAnimating
);

MessageResponse.displayName = "MessageResponse";

type ChatMessageItemProps = {
  message: ClerioUIMessage;
  conversationId: string;
  isStreaming: boolean;
  useStaticMode: boolean;
  onEditQuery?: (text: string) => void;
};

/**
 * Memoized per-message row. The `message` object keeps a stable identity for
 * unchanged messages across throttled stream updates, so a chunk only
 * re-renders the message that grew — not the whole thread. Branch handling
 * lives here so the callbacks stay stable per message.
 */
const ChatMessageItem = memo(function ChatMessageItem({
  message,
  conversationId,
  isStreaming,
  useStaticMode,
  onEditQuery,
}: ChatMessageItemProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const rawText = message.parts
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("");

  const handleBranch = useCallback(() => {
    startTransition(async () => {
      try {
        const newId = await createBranch(conversationId, message.id);
        toast.success("Timeline branched!");
        router.push(`/app/c/${newId}`);
      } catch (err) {
        toast.error(`Failed to create branch - ${err}`);
      }
    });
  }, [conversationId, message.id, router]);

  return (
    <Message from={message.role}>
      {message.role === "assistant" && (
        <ChatChainOfThought message={message} isStreaming={isStreaming} />
      )}

      {rawText && (
        <MessageContent>
          <MessageResponse
            components={message.role === "assistant" ? CITATION_COMPONENTS : undefined}
            // Keep the newest assistant message on "streaming" mode for its
            // whole lifetime so the end-of-stream transition never re-parses
            // it; older messages render with cheap static parsing instead.
            mode={useStaticMode ? "static" : "streaming"}
            // Per-token CSS fade-ins animate plain prose but not custom
            // citation pills or formatted spans on the same timeline, which
            // read as out-of-order rendering; render tokens at full opacity.
            animated={false}
            isAnimating={false}
          >
            {message.role === "assistant"
              ? preprocessCitations(rawText, isStreaming)
              : rawText}
          </MessageResponse>
        </MessageContent>
      )}

      <MessageActions
        className={`opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-200 ${
          message.role === "user" ? "justify-end" : "justify-start"
        }`}
      >
        {message.role === "user" && onEditQuery && (
          <MessageAction
            tooltip="Edit query"
            label="Edit query"
            onClick={() => onEditQuery(rawText)}
          >
            <PencilIcon className="size-4" />
          </MessageAction>
        )}
        <CopyMessageButton text={rawText} />
        <MessageAction
          tooltip="Branch from this message"
          onClick={handleBranch}
          disabled={isPending}
        >
          <GitForkIcon className="size-4" />
        </MessageAction>
      </MessageActions>
    </Message>
  );
});

export function ChatMessages({
  messages,
  status,
  conversationId,
  onCitationClick,
  onEditQuery,
}: ChatMessagesProps) {
  const isWaiting =
    status === "submitted" && messages.at(-1)?.role === "user";

  return (
    <Conversation>
      <CitationClickContext.Provider
        value={onCitationClick ?? noopCitationClick}
      >
        <ConversationContent className="py-6">
          {messages.map((message, index) => {
            const isLastRow = index === messages.length - 1;
            const isStreaming =
              status === "streaming" &&
              message.role === "assistant" &&
              isLastRow;

            return (
              <ChatMessageItem
                key={message.id}
                message={message}
                conversationId={conversationId}
                isStreaming={isStreaming}
                useStaticMode={!(message.role === "assistant" && isLastRow)}
                onEditQuery={onEditQuery}
              />
            );
          })}

          {isWaiting && (
            <Message from="assistant">
              <MessageContent>
                <Loader />
              </MessageContent>
            </Message>
          )}
        </ConversationContent>
      </CitationClickContext.Provider>

      <ConversationScrollButton />
    </Conversation>
  );
}
