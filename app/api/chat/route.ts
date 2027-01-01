import { loadChatMessages, saveChatMessages } from "@/features/ai/actions/chat-store";
import { generateNotebookTitle } from "@/features/ai/actions/generate-title";
import { getChatModel } from "@/features/ai/utils/model";
import { requireUser } from "@/features/auth/action/require-user";
import { prisma } from "@/lib/db";
import { retrieveChunks } from "@/lib/retriever";
import { auth } from "@clerk/nextjs/server";
import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";

export async function POST(req: Request) {
  await auth.protect();

  const { message, id }: { message: UIMessage; id: string } = await req.json();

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
  // response below is returned right away, so the client leaves the "pending
  // spinner" state as soon as the response headers flush instead of waiting
  // for retrieval (embeddings + rerank + vector searches) to finish.
  const ragPromise: Promise<Awaited<ReturnType<typeof retrieveChunks>> | null> =
    userText.trim()
      ? retrieveChunks(userText, id).catch((ragErr) => {
          console.error("RAG retrieval failed (falling back to base LLM):", ragErr);
          return null;
        })
      : Promise.resolve(null);

  const maxOutputTokens = Number.parseInt(process.env.MAX_TOKENS ?? "", 10);

  const uiStream = createUIMessageStream({
    execute: async ({ writer }) => {
      let ragSystemPrompt = conversation.systemPrompt ?? "";

      const retrieved = await ragPromise;
      const chunks = retrieved?.chunks ?? [];

      if (chunks.length > 0) {
        const contextBlock = chunks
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

        ragSystemPrompt = `You are Clerio Notebook, an expert research assistant. Answer the user's question using ONLY the context below.

When you state a fact from the context, you MUST append a citation in this EXACT format at the end of the sentence:
[[Source: {sourceName} | Type: {sourceType} | Page: {page} | Time: {timestamp} | VideoId: {videoId} | Url: {url} | Text: {excerpt}]]

Rules for the citation fields:
- sourceName: The title or name of the source from the context.
- sourceType: "pdf", "youtube", or "website".
- Page: page number for PDFs (leave empty for others).
- Time: exact integer timestamp in seconds for YouTube (leave empty for others).
- VideoId: copy exact VideoId for YouTube (leave empty for others).
- Url: For website sources, copy the exact Url provided in the context.
- Text: MUST contain the exact short phrase or sentence (5-15 words) copied verbatim from the context supporting your statement.

Examples:
- "Binary trees are hierarchical structures. [[Source: DataStructures.pdf | Type: pdf | Page: 45 | Time:  | VideoId:  | Url:  | Text: A binary tree is a hierarchical data structure]]"
- "Dijkstra explained this at the 15-minute mark. [[Source: MIT 6.006 Lecture | Type: youtube | Page:  | Time: 900 | VideoId: EjnY6ufG604 | Url:  | Text: shortest path algorithm]]"
- "Mary Cover Jones pioneered early desensitization techniques. [[Source: Desensitization (psychology) | Type: website | Page:  | Time:  | VideoId:  | Url: https://en.wikipedia.org/wiki/Desensitization_(psychology) | Text: Psychologist Mary Cover Jones pioneered early desensitization techniques]]"

If the answer is not in the context, say you don't know — do not make up information.
The user's name is ${user.firstName ?? "there"}.

Context:
${contextBlock}`;
      } else if (userText.trim() && retrieved === null && !ragSystemPrompt) {
        // Retrieval failed with no stored system prompt to fall back to.
        ragSystemPrompt = `You are Clerio Notebook, an expert research assistant. The user is ${user.firstName ?? "there"}.`;
      }

      const result = streamText({
        model: getChatModel(conversation.model),
        system: ragSystemPrompt,
        messages: await convertToModelMessages(messages),
        maxOutputTokens: Number.isFinite(maxOutputTokens) ? maxOutputTokens : 2048,
        stopWhen: stepCountIs(3),
      });

      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          originalMessages: messages,
          generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
          onEnd: async ({ messages: finalMessages }) => {
            try {
              await saveChatMessages(id, finalMessages, { updateTitle: false });
            } catch (error) {
              console.error("Failed to save final messages:", error);
            }
          },
        })
      );
    },
  });

  return createUIMessageStreamResponse({
    stream: uiStream,
    headers: {
      // Prevent intermediary/proxy buffering from stalling SSE delivery.
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
