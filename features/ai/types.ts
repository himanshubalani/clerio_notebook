import type { UIMessage } from "ai";

/**
 * A single research-step progress marker streamed from the chat route via a
 * `data-step` UI message part. The chunk `id` lets the AI SDK replace the part
 * in place (running -> complete/error) instead of appending duplicates.
 */
export type RagStepData = {
  id: string;
  label: string;
  description?: string;
  status: "running" | "complete" | "error";
  results?: Array<{ title: string; url?: string }>;
};

/** Shape of the Tavily `webSearch` tool output returned to the model and UI. */
export type WebSearchOutput = {
  query: string;
  results: Array<{
    title: string;
    url: string;
    content: string;
  }>;
};

/**
 * Typed UI message for Clerio chats. The data part map (`step`) and tool map
 * (`webSearch`) make `message.parts` fully typed on both server and client:
 * `data-step` parts carry `RagStepData`, and `tool-webSearch` parts carry the
 * query input and `WebSearchOutput` output.
 */
export type ClerioUIMessage = UIMessage<
  never,
  {
    step: RagStepData;
  },
  {
    webSearch: {
      input: { query: string };
      output: WebSearchOutput;
    };
  }
>;
