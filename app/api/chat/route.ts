import { loadChatMessages, saveChatMessages } from "@/features/ai/actions/chat-store";
import { generateNotebookTitle } from "@/features/ai/actions/generate-title";
import { getChatModel } from "@/features/ai/utils/model";
import { requireUser } from "@/features/auth/action/require-user";
import type { ClerioUIMessage } from "@/features/ai/types";
import { prisma } from "@/lib/db";
import { retrieveChunks } from "@/lib/retriever";
import { auth } from "@clerk/nextjs/server";
import { tavily } from "@tavily/core";
import { z } from "zod";
import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  tool,
  toUIMessageStream,
  type UIMessage,
} from "ai";

const tvly = tavily({ apiKey: process.env.TAVILY_API_KEY });

const RECENCY_PATTERN =
  /\b(latest|current|recent|today|now|new|news|trend|trends|20\d{2}|update|updates|modern|best .* right now)\b/i;

const CITATION_RULES = `When you state a fact from a source, append a citation in this exact format at the end of the sentence:
[[Source: {sourceName} | Type: {sourceType} | Page: {page} | Time: {timestamp} | VideoId: {videoId} | Url: {url} | Text: {excerpt}]]

Citation fields:
- sourceName: the title or name of the source.
- sourceType: "pdf", "youtube", or "website".
- Page: the PDF page number; leave empty for other types.
- Time: the exact integer timestamp in seconds for YouTube; leave empty for other types.
- VideoId: the exact YouTube video ID; leave empty for other types.
- Url: the exact URL provided for a website; leave empty for other types.
- Text: 5-15 words copied verbatim from the source/result that support the claim.`;

export async function POST(req: Request) {
  await auth.protect();

  const {
    message,
    id,
    webSearch: webSearchEnabled = false,
  }: { message: UIMessage; id: string; webSearch?: boolean } = await req.json();

  if (!message || !id) {
    return new Response("Missing message or conversation id", { status: 400 });
  }

  const user = await requireUser();

  // 1. Ensure conversation exists (lazy creation)
  let conversation = await prisma.conversation.findFirst({
    where: { id, userId: user.id },
  });

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: { id, userId: user.id, title: "New Notebook" },
    });
  }

  const previousMessages = await loadChatMessages(id);
  const alreadySaved = previousMessages.some((stored) => stored.id === message.id);
  const messages = alreadySaved ? previousMessages : [...previousMessages, message];

  if (!alreadySaved) {
    await saveChatMessages(id, [message]);
  }

  const userText =
    message.role === "user"
      ? message.parts
          .filter((p) => p.type === "text")
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((p) => (p as any).text as string)
          .join("")
      : "";

  // 2. Generate title on first message using lightest GPT nano model
  const isFirstMessage =
    previousMessages.length === 0 ||
    conversation.title === "New Notebook" ||
    conversation.title === "New Chat";

  if (isFirstMessage && userText.trim()) {
    prisma.source
      .findMany({
        where: { conversationId: id },
        select: { name: true, url: true, type: true },
      })
      .then(async (sources) => {
        const title = await generateNotebookTitle({ query: userText, sources });
        if (title && title !== conversation?.title) {
          await prisma.conversation.update({
            where: { id },
            data: { title },
          });
        }
      })
      .catch((e) => console.error("Failed to generate notebook title:", e));
  }

  // 3. RAG retrieval — kicked off immediately but NOT awaited here. The stream
  // response below is returned right away, and live `data-step` progress
  // parts are emitted into the stream while retrieval runs.
  const ragPromise: Promise<Awaited<ReturnType<typeof retrieveChunks>> | null> =
    userText.trim()
      ? retrieveChunks(userText, id).catch((ragErr) => {
          console.error("RAG retrieval failed (falling back to base LLM):", ragErr);
          return null;
        })
      : Promise.resolve(null);

  // Only expose the Tavily tool when the composer toggle is on AND a key is
  // configured; otherwise stream a plain RAG/LLM answer.
  const webSearchUsable = webSearchEnabled && Boolean(process.env.TAVILY_API_KEY);
  if (webSearchEnabled && !webSearchUsable) {
    console.error("Web search requested but TAVILY_API_KEY is not set.");
  }

  const webSearchTool = tool({
    description:
      "Search the web using Tavily for up-to-date information or facts not present in the notebook sources.",
    inputSchema: z.object({
      query: z.string().describe("Focused web search query"),
    }),
    execute: async ({ query }) => {
      const res = await tvly.search(query, {
        maxResults: 5,
        searchDepth: "basic",
      });

      return {
        query,
        results: res.results.map((r) => ({
          title: r.title,
          url: r.url,
          content: r.content.slice(0, 600),
        })),
      };
    },
  });

  const maxOutputTokens = Number.parseInt(process.env.MAX_TOKENS ?? "", 10);

  const stream = createUIMessageStream<ClerioUIMessage>({
    // Persistence mode: the stream assigns the response message an id and the
    // final messages (including streamed tool/data parts) are saved on end.
    originalMessages: messages as ClerioUIMessage[],
    generateId: createIdGenerator({ prefix: "msg", size: 16 }),
    execute: async ({ writer }) => {
      // Open the assistant message immediately so the trace renders at once.
      writer.write({ type: "start" });

      let contextBlock = "(No relevant passages found in notebook sources.)";
      let chunks: Awaited<ReturnType<typeof retrieveChunks>>["chunks"] = [];

      if (userText.trim()) {
        // Live step: searching notebook sources (same id updates in place).
        writer.write({
          type: "data-step",
          id: "rag-retrieve",
          data: {
            id: "rag-retrieve",
            label: "Searching notebook sources",
            description: "Running multi-query + HyDE retrieval",
            status: "running",
          },
        });

        const retrieved = await ragPromise;
        chunks = retrieved?.chunks ?? [];

        if (chunks.length > 0) {
          const uniqueSources = [
            ...new Set(chunks.map((c) => c.source).filter(Boolean)),
          ] as string[];

          writer.write({
            type: "data-step",
            id: "rag-retrieve",
            data: {
              id: "rag-retrieve",
              label: `Found ${chunks.length} relevant passages`,
              description: retrieved?.queries.rewritten,
              status: "complete",
              results: uniqueSources.map((s) => ({ title: s })),
            },
          });

          contextBlock = chunks
            .map((c, i) => {
              const type =
                c.metadata?.type ||
                (c.metadata?.videoId
                  ? "youtube"
                  : c.metadata?.sourceUrl || c.source?.startsWith("http")
                  ? "website"
                  : "pdf");
              const url =
                c.metadata?.sourceUrl ||
                (c.source?.startsWith("http") ? c.source : "");

              return (
                `[${i + 1}] Source: ${c.source ?? "unknown"} | ` +
                `Type: ${type} | ` +
                `Url: ${url} | ` +
                `Page: ${c.metadata?.page ?? ""} | ` +
                `Time: ${c.metadata?.timestamp ?? ""} | ` +
                `VideoId: ${c.metadata?.videoId ?? ""}\n` +
                c.text
              );
            })
            .join("\n\n");
        } else if (retrieved === null) {
          writer.write({
            type: "data-step",
            id: "rag-retrieve",
            data: {
              id: "rag-retrieve",
              label: "Notebook search failed — continuing",
              status: "error",
            },
          });
        } else {
          writer.write({
            type: "data-step",
            id: "rag-retrieve",
            data: {
              id: "rag-retrieve",
              label: "No relevant notebook passages found",
              status: "complete",
            },
          });
        }
      }

      const today = new Date().toISOString().slice(0, 10);
      const additionalInstructions = conversation.systemPrompt?.trim()
        ? `\n\nAdditional user instructions (follow when consistent with the source and citation rules):\n${conversation.systemPrompt.trim()}`
        : "";
      const ragSystemPrompt = webSearchUsable
        ? `You are Clerio Notebook, an expert research assistant. Today's date is ${today}.
The user's name is ${user.firstName ?? "there"}.

Web search is enabled by the user. Follow these priorities:
1. For notebook-specific questions, prefer relevant facts from the uploaded notebook sources below.
2. If the notebook context does not clearly and completely answer the question, if it is empty, or if the user asks for recent, latest, current, or otherwise time-sensitive information, you MUST call the webSearch tool before answering. Do not stop at an "I don't know based on the notebook" response when web search can help.
3. Prefer accurate, current sources. Treat the current date as ${today}.
4. When notebook sources and web results both help, combine them and make clear which claims come from which source.
5. Do not fabricate facts or citations. If web search cannot answer the question, state that limitation clearly.

${CITATION_RULES}

Notebook Context:\n${contextBlock}${additionalInstructions}`
        : `You are Clerio Notebook, an expert research assistant. Today's date is ${today}.
The user's name is ${user.firstName ?? "there"}.
Answer the user's question using ONLY the notebook context below. If the answer is not supported by this context, say you don't know. Do not use outside knowledge or make up information.

${CITATION_RULES}

Notebook Context:\n${contextBlock}${additionalInstructions}`;

      const maxScore = chunks.reduce(
        (max, chunk) => Math.max(max, chunk.bestScore ?? 0),
        0
      );
      const needsWebSearch =
        webSearchUsable &&
        (chunks.length === 0 ||
          maxScore < 0.45 ||
          RECENCY_PATTERN.test(userText));

      const result = streamText({
        model: getChatModel(conversation.model),
        system: ragSystemPrompt,
        messages: await convertToModelMessages(messages, {
          // Persisted tool parts from earlier turns convert cleanly when the
          // toolset is known; data parts are ignored by default.
          tools: webSearchUsable ? { webSearch: webSearchTool } : undefined,
        }),
        // Forward the browser's abort so clicking Stop also cancels the
        // upstream OpenAI/Tavily work instead of billing tokens in the dark.
        abortSignal: req.signal,
        ...(webSearchUsable ? { tools: { webSearch: webSearchTool } } : {}),
        prepareStep: ({ stepNumber }) =>
          stepNumber === 0 && needsWebSearch
            ? { toolChoice: { type: "tool", toolName: "webSearch" } }
            : {},
        maxOutputTokens: Number.isFinite(maxOutputTokens) ? maxOutputTokens : 2048,
        stopWhen: stepCountIs(3),
      });

      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          // The outer stream already emitted the assistant message `start`.
          sendStart: false,
        })
      );
    },
    onEnd: async ({ messages: finalMessages }) => {
      // Only the newly generated assistant message needs persisting — the
      // user message and all earlier turns are already stored. Saving just
      // this row keeps the HTTP stream from staying open behind a long
      // sequential persistence pass, which is what kept `status` stuck on
      // "streaming" (and the Stop button pinned) after the last token.
      const lastMessage = finalMessages.at(-1);
      if (!lastMessage || lastMessage.role !== "assistant") return;

      try {
        await saveChatMessages(id, [lastMessage], { updateTitle: false });
      } catch (error) {
        console.error("Failed to save final message:", error);
      }
    },
  });

  return createUIMessageStreamResponse({
    stream,
    headers: {
      // Prevent intermediary/proxy buffering from stalling SSE delivery.
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
