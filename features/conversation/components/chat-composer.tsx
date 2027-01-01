"use client";

import * as React from "react";
import { ArrowUpIcon, CheckIcon, GlobeIcon, SquareIcon } from "lucide-react";
import {
  InputGroup,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

export type ChatComposerHandle = {
  setDraft: (text: string) => void;
};

type ChatComposerProps = {
  ref?: React.Ref<ChatComposerHandle>;
  onSend: (
    content: string,
    options: { webSearch: boolean }
  ) => Promise<void> | void;
  onStop?: () => void;
  isSending?: boolean;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
};

/**
 * Message input form with Web Search toggle and Send/Stop button.
 * The textarea and toggle stay editable while streaming so users can draft
 * their next prompt instead of staring at a locked input.
 */
export function ChatComposer({
  ref,
  onSend,
  onStop,
  isSending = false,
  placeholder = "Ask your sources a question…",
  className,
  autoFocus = false,
}: ChatComposerProps) {
  const [value, setValue] = React.useState("");
  const [webSearch, setWebSearch] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useImperativeHandle(
    ref,
    () => ({
      setDraft(text: string) {
        setValue(text);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(text.length, text.length);
        });
      },
    }),
    []
  );

  React.useEffect(() => {
    if (autoFocus) {
      textareaRef.current?.focus();
    }
  }, [autoFocus]);

  async function handleSubmit(event?: React.FormEvent) {
    event?.preventDefault();
    if (isSending) return; // keep the draft intact while streaming

    const content = value.trim();
    if (!content) return;

    setValue("");
    await onSend(content, { webSearch });
    textareaRef.current?.focus();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!isSending) {
        void handleSubmit();
      }
    }
  }

  const canSend = value.trim().length > 0;

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className={cn("mx-auto w-full max-w-3xl px-4 pb-4 md:px-6", className)}
    >
      <InputGroup className="flex-col items-stretch h-auto min-h-24 rounded-3xl border-border/80 bg-background shadow-sm dark:bg-input/40 has-[textarea]:items-stretch">
        <InputGroupTextarea
          ref={textareaRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            webSearch ? "Ask your sources and search the web…" : placeholder
          }
          rows={1}
          className="max-h-48 min-h-12 px-4 pt-3.5 pb-1 text-[15px] leading-relaxed"
        />

        {/* Bottom action row inside the input */}
        <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
          <button
            type="button"
            aria-pressed={webSearch}
            onClick={() => setWebSearch((prev) => !prev)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
              webSearch
                ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15"
                : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <GlobeIcon className="size-3.5" />
            <span>Web search</span>
            {webSearch && <CheckIcon className="size-3" />}
          </button>

          {isSending && onStop ? (
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="default"
              onClick={onStop}
              className="size-8 rounded-full"
              aria-label="Stop generating"
              title="Stop generating"
            >
              <SquareIcon className="size-3.5 fill-current" />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              size="icon-sm"
              variant="default"
              disabled={!canSend}
              className="size-8 rounded-full"
              aria-label="Send message"
            >
              <ArrowUpIcon />
            </InputGroupButton>
          )}
        </div>
      </InputGroup>
      <p className="mt-2 text-center text-xs text-muted-foreground">
        Clerio is outsourcing AI responses via OpenAI models and can make
        mistakes, please verify responses.
      </p>
    </form>
  );
}
