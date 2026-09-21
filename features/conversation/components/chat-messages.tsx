//clerio_notebook/features/conversation/components/chat-messages.tsx
"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { type ChatStatus, type UIMessage } from "ai";
import { GitForkIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { createBranch } from "@/features/conversation/actions/conversation-actions";
import { CopyMessageButton } from "@/components/ui/copy-message";
import { Button } from "@/components/ui/button";
import {
  ButtonGroup,
  ButtonGroupText,
} from "@/components/ui/button-group";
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
} from "@/components/ai-elements/conversation";
import { Loader } from "@/components/ai-elements/loader";
import type { ComponentProps, HTMLAttributes, ReactElement } from "react";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
   useState,
} from "react"; 
import type { Element as HastElement } from "hast";

/** A citation parsed from the AI response text. */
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
  messages: UIMessage[];
  status: ChatStatus;
  conversationId: string;
  onCitationClick?: (citation: ParsedCitation) => void;
};

const CITATION_REGEX =
  /\[\[Source:\s*(.*?)\s*\|\s*Type:\s*(.*?)\s*\|\s*Page:\s*(.*?)\s*\|\s*Time:\s*(.*?)(?:\s*\|\s*VideoId:\s*(.*?))?(?:\s*\|\s*Text:\s*([\s\S]*?))?\]\]/g;

const CITATION_LINK_PREFIX = "https://citation.internal/";

/**
 * Builds a URL with a "Scroll To Text Fragment" hash so Chrome/Edge
 * highlights and scrolls to the matching passage on load.
 * Falls back to the plain URL when there's nothing to match on.
 */
function buildTextFragmentUrl(baseUrl: string, rawText?: string): string {
  if (!rawText) return baseUrl;

  const cleaned = rawText
    .replace(/\[\[Source:.*?\]\]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return baseUrl;

  const WORD_WINDOW = 4;       // words taken from each end for long passages
  const MAX_INLINE_WORDS = 10; // below this, match the whole phrase verbatim

  const words = cleaned.split(" ");

  const fragmentValue =
    words.length <= MAX_INLINE_WORDS
      ? encodeFragmentPart(cleaned)
      : `${encodeFragmentPart(words.slice(0, WORD_WINDOW).join(" "))},${encodeFragmentPart(
          words.slice(-WORD_WINDOW).join(" ")
        )}`;

  const [urlWithoutHash, existingHash] = baseUrl.split("#");
  const hashPrefix = existingHash ? `#${existingHash}` : "#";

  return `${urlWithoutHash}${hashPrefix}:~:text=${fragmentValue}`;
}

/**
 * encodeURIComponent already escapes "," and "&" (spec-reserved delimiters).
 * It leaves "-" untouched, but "-" is also a reserved delimiter (prefix-,/,-suffix),
 * so it needs an extra pass.
 */
function encodeFragmentPart(text: string): string {
  return encodeURIComponent(text).replace(/-/g, "%2D");
}

function preprocessCitations(text: string) {
  const regex = new RegExp(CITATION_REGEX.source, "g");

  return text.replace(
    regex,
    (_match, sourceName, type, page, timestamp, videoId, rawText) => {
      const payload = encodeURIComponent(
        JSON.stringify({
          sourceName,
          type,
          page,
          timestamp,
          videoId: videoId?.trim() || undefined,
          rawText: rawText?.trim() || undefined,
        })
      );

      return `[${sourceName}](${CITATION_LINK_PREFIX}${payload})`;
    }
  );
}

function makeCitationLink(onCitationClick?: (c: ParsedCitation) => void) {
  return function CitationLink({
    href,
    children,
    ...props
  }: ComponentProps<"a"> & { node?: HastElement }) {
    if (href?.startsWith(CITATION_LINK_PREFIX)) {
      const citation: ParsedCitation = JSON.parse(
        decodeURIComponent(href.slice(CITATION_LINK_PREFIX.length))
      );

      const handleClick = () => {
        if (citation.type === "website") {
          const baseUrl = citation.sourceUrl ?? citation.sourceName;
          if (!baseUrl) return;
          window.open(
            buildTextFragmentUrl(baseUrl, citation.rawText),
            "_blank",
            "noopener,noreferrer"
          );
          return; // website citations never open the panel
        }
        onCitationClick?.(citation);
      };

      return (
        <button
          type="button"
          onClick={handleClick}
          className="mx-1 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors"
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
        rel="noreferrer"
        className="underline"
        {...props}
      >
        {children}
      </a>
    );
  };
}

// ============================================================================
// Message Components
// ============================================================================

/** Props for a single message row, including the sender role. */
export type MessageProps = HTMLAttributes<HTMLDivElement> & {
  from: UIMessage["role"];
};

/** Message row container; aligns user messages right and assistant messages left. */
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

/** Props for the message bubble/content wrapper. */
export type MessageContentProps = HTMLAttributes<HTMLDivElement>;

/** Styled bubble area containing the message body. */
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

/** Props for the horizontal row of message action buttons. */
export type MessageActionsProps = ComponentProps<"div">;

/** Horizontal flex container for message-level action buttons. */
export const MessageActions = ({
  className,
  children,
  ...props
}: MessageActionsProps) => (
  <div className={cn("flex items-center gap-1", className)} {...props}>
    {children}
  </div>
);

/** Props for a single icon action button with optional tooltip. */
export type MessageActionProps = ComponentProps<typeof Button> & {
  tooltip?: string;
  label?: string;
  tooltipOpen?: boolean;
  onTooltipOpenChange?: (open: boolean) => void;
};

/** Icon button for message actions (copy, regenerate, etc.) with optional tooltip. */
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
      <Tooltip
        open={tooltipOpen}
        onOpenChange={onTooltipOpenChange}
      >
        <TooltipTrigger>
          {button}
        </TooltipTrigger>
        <TooltipContent>
          <p>{tooltip}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

// ============================================================================
// Message Branch Components
// ============================================================================

interface MessageBranchContextType {
  currentBranch: number;
  totalBranches: number;
  goToPrevious: () => void;
  goToNext: () => void;
  branches: ReactElement[];
  setBranches: (branches: ReactElement[]) => void;
}

const MessageBranchContext = createContext<MessageBranchContextType | null>(
  null
);

/** Hook to access branch navigation state; must be used within `MessageBranch`. */
const useMessageBranch = () => {
  const context = useContext(MessageBranchContext);

  if (!context) {
    throw new Error(
      "MessageBranch components must be used within MessageBranch"
    );
  }

  return context;
};

/** Props for the multi-branch message container. */
export type MessageBranchProps = HTMLAttributes<HTMLDivElement> & {
  defaultBranch?: number;
  onBranchChange?: (branchIndex: number) => void;
};

/** Context provider for navigating between multiple response variants (branches). */
export const MessageBranch = ({
  defaultBranch = 0,
  onBranchChange,
  className,
  ...props
}: MessageBranchProps) => {
  const [currentBranch, setCurrentBranch] = useState(defaultBranch);
  const [branches, setBranches] = useState<ReactElement[]>([]);

  const handleBranchChange = useCallback(
    (newBranch: number) => {
      setCurrentBranch(newBranch);
      onBranchChange?.(newBranch);
    },
    [onBranchChange]
  );

  const goToPrevious = useCallback(() => {
    const newBranch =
      currentBranch > 0 ? currentBranch - 1 : branches.length - 1;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const goToNext = useCallback(() => {
    const newBranch =
      currentBranch < branches.length - 1 ? currentBranch + 1 : 0;
    handleBranchChange(newBranch);
  }, [currentBranch, branches.length, handleBranchChange]);

  const contextValue = useMemo<MessageBranchContextType>(
    () => ({
      branches,
      currentBranch,
      goToNext,
      goToPrevious,
      setBranches,
      totalBranches: branches.length,
    }),
    [branches, currentBranch, goToNext, goToPrevious]
  );

  return (
    <MessageBranchContext.Provider value={contextValue}>
      <div
        className={cn("grid w-full gap-2 [&>div]:pb-0", className)}
        {...props}
      />
    </MessageBranchContext.Provider>
  );
};

/** Props for the branch content area that shows one variant at a time. */
export type MessageBranchContentProps = HTMLAttributes<HTMLDivElement>;

/** Renders only the currently active branch child. */
export const MessageBranchContent = ({
  children,
  ...props
}: MessageBranchContentProps) => {
  const { currentBranch, setBranches, branches } = useMessageBranch();
  const childrenArray = useMemo(
    () => (Array.isArray(children) ? children : [children]),
    [children]
  );

  // Use useEffect to update branches when they change
  useEffect(() => {
    if (branches.length !== childrenArray.length) {
      setBranches(childrenArray);
    }
  }, [childrenArray, branches, setBranches]);

  return childrenArray.map((branch, index) => (
    <div
      className={cn(
        "grid gap-2 overflow-hidden [&>div]:pb-0",
        index === currentBranch ? "block" : "hidden"
      )}
      key={branch.key}
      {...props}
    >
      {branch}
    </div>
  ));
};

/** Props for the branch navigation button group. */
export type MessageBranchSelectorProps = ComponentProps<typeof ButtonGroup>;

/** Button group for branch navigation; hidden when there is only one branch. */
export const MessageBranchSelector = ({
  className,
  ...props
}: MessageBranchSelectorProps) => {
  const { totalBranches } = useMessageBranch();

  // Don't render if there's only one branch
  if (totalBranches <= 1) {
    return null;
  }

  return (
    <ButtonGroup
      className={cn(
        "[&>*:not(:first-child)]:rounded-l-md [&>*:not(:last-child)]:rounded-r-md",
        className
      )}
      orientation="horizontal"
      {...props}
    />
  );
};

/** Props for the previous-branch navigation button. */
export type MessageBranchPreviousProps = ComponentProps<typeof Button>;

/** Navigates to the previous message branch variant. */
export const MessageBranchPrevious = ({
  children,
  ...props
}: MessageBranchPreviousProps) => {
  const { goToPrevious, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Previous branch"
      disabled={totalBranches <= 1}
      onClick={goToPrevious}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronLeftIcon size={14} />}
    </Button>
  );
};

/** Props for the next-branch navigation button. */
export type MessageBranchNextProps = ComponentProps<typeof Button>;

/** Navigates to the next message branch variant. */
export const MessageBranchNext = ({
  children,
  ...props
}: MessageBranchNextProps) => {
  const { goToNext, totalBranches } = useMessageBranch();

  return (
    <Button
      aria-label="Next branch"
      disabled={totalBranches <= 1}
      onClick={goToNext}
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
    >
      {children ?? <ChevronRightIcon size={14} />}
    </Button>
  );
};

/** Props for the branch page indicator (`N of M`). */
export type MessageBranchPageProps = HTMLAttributes<HTMLSpanElement>;

/** Displays the current branch index and total count (e.g. "2 of 3"). */
export const MessageBranchPage = ({
  className,
  ...props
}: MessageBranchPageProps) => {
  const { currentBranch, totalBranches } = useMessageBranch();

  return (
    <ButtonGroupText
      className={cn(
        "border-none bg-transparent text-muted-foreground shadow-none",
        className
      )}
      {...props}
    >
      {currentBranch + 1} of {totalBranches}
    </ButtonGroupText>
  );
};

// ============================================================================
// Response & Toolbar Components
// ============================================================================

const streamdownPlugins = { cjk, code, math, mermaid };

/** Props for the markdown response renderer. */
export type MessageResponseProps = ComponentProps<typeof Streamdown>;

/** Renders assistant markdown with code, math, mermaid, and CJK plugins via Streamdown. */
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

/** Props for the message toolbar container. */
export type MessageToolbarProps = ComponentProps<"div">;

/** Bottom toolbar row for message-level controls (actions, branch selector, etc.). */
export const MessageToolbar = ({
  className,
  children,
  ...props
}: MessageToolbarProps) => (
  <div
    className={cn(
      "mt-4 flex w-full items-center justify-between gap-4",
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export function ChatMessages({
  messages,
  status,
  conversationId,
  onCitationClick,
}: ChatMessagesProps) {
  const isWaiting =
    status === "submitted" && messages.at(-1)?.role === "user";
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleBranch = (messageId: string) => {
    startTransition(async () => {
      try {
        const newId = await createBranch(conversationId, messageId);
        toast.success("Timeline branched!");
        router.push(`/app/app/c/${newId}`);
      } catch (err) {
        toast.error(`Failed to create branch - ${err}`);
      }
    });
  };

  return (
    <Conversation>
      <ConversationContent className="py-6">
        {messages.map((message) => {
          const rawText = message.parts
            .filter((p) => p.type === "text")
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((p) => (p as any).text as string)
            .join("");

          return (
            <Message key={message.id} from={message.role}>
              <MessageContent>
                {message.role === "assistant" ? (
                  <MessageResponse
                    components={{ a: makeCitationLink(onCitationClick) }}
                  >
                    {preprocessCitations(rawText)}
                  </MessageResponse>
                ) : (
                  <MessageResponse>{rawText}</MessageResponse>
                )}
              </MessageContent>

              <MessageActions
                className={`opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-200 ${
                  message.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <CopyMessageButton text={rawText} />
                <MessageAction
                  tooltip="Branch from this message"
                  onClick={() => handleBranch(message.id)}
                  disabled={isPending}
                >
                  <GitForkIcon className="size-4" />
                </MessageAction>
              </MessageActions>
            </Message>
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
    </Conversation>
  );
}
