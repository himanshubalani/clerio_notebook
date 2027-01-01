"use server";

import { isTextUIPart, type UIMessage } from "ai";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";

function getMessageText(message: UIMessage) {
  return message.parts.filter(isTextUIPart).map((part) => part.text).join("");
}

function toUIMessageParts(
  parts: Prisma.JsonValue | null,
  content: string
): UIMessage["parts"] {
  const stored = parts as UIMessage["parts"] | null;
  if (Array.isArray(stored) && stored.length > 0) return stored;
  return [{ type: "text", text: content }];
}

export async function loadChatMessages(
  conversationId: string
): Promise<UIMessage[]> {
  let currentId: string | null = conversationId;
  const lineage: { convId: string; upToMsgId: string | null }[] = [];

  // Trace back to the root of the conversation tree
  while (currentId) {
    const conv: {
      id: string;
      forkedFromId: string | null;
      forkedFromMessageId: string | null;
    } | null = await prisma.conversation.findUnique({
      where: { id: currentId },
      select: { id: true, forkedFromId: true, forkedFromMessageId: true },
    });
    if (!conv) break;
    lineage.unshift({ convId: conv.id, upToMsgId: conv.forkedFromMessageId });
    currentId = conv.forkedFromId;
  }

  const allMessages = [];

  for (const part of lineage) {
    if (part.upToMsgId) {
      const boundaryMsg = await prisma.message.findUnique({
        where: { id: part.upToMsgId },
        select: { createdAt: true },
      });
      if (boundaryMsg) {
        const msgs = await prisma.message.findMany({
          where: {
            conversationId: part.convId,
            createdAt: { lte: boundaryMsg.createdAt },
          },
          orderBy: { createdAt: "asc" },
        });
        allMessages.push(...msgs);
      }
    } else {
      const msgs = await prisma.message.findMany({
        where: { conversationId: part.convId },
        orderBy: { createdAt: "asc" },
      });
      allMessages.push(...msgs);
    }
  }

  // Deduplicate in case of exact timestamp boundary overlaps
  const uniqueMsgs = Array.from(
    new Map(allMessages.map((m) => [m.id, m])).values()
  );

  return uniqueMsgs.map((row) => ({
    id: row.id,
    role: row.role === "ASSISTANT" ? "assistant" : "user",
    parts: toUIMessageParts(row.parts, row.content),
  }));
}

export async function saveChatMessages(
  conversationId: string,
  messages: UIMessage[],
  options: { updateTitle?: boolean } = {}
) {
  const { updateTitle = true } = options;

  const nonSystem = messages.filter((message) => message.role !== "system");
  if (nonSystem.length === 0) return;

  // 1 query instead of N sequential lookups to protect parent-branch rows.
  const existingRows = await prisma.message.findMany({
    where: { id: { in: nonSystem.map((message) => message.id) } },
    select: { id: true, conversationId: true },
  });
  const ownerMap = new Map(
    existingRows.map((row) => [row.id, row.conversationId])
  );

  // Skip rows that already belong to a different (parent) conversation.
  const toSave = nonSystem.filter((message) => {
    const owner = ownerMap.get(message.id);
    return !owner || owner === conversationId;
  });

  const upserts = toSave.map((message) => {
    const content = getMessageText(message);
    const role = message.role === "assistant" ? "ASSISTANT" : "USER";

    return prisma.message.upsert({
      where: { id: message.id },
      create: {
        id: message.id,
        conversationId,
        role,
        status: "COMPLETE",
        content,
        parts: message.parts as Prisma.InputJsonValue,
      },
      update: {
        content,
        parts: message.parts as Prisma.InputJsonValue,
        status: "COMPLETE",
      },
    });
  });

  // Resolve the title change (if any) up front so every write runs in a
  // single parallel batch — no extra conversation read when title updates
  // are disabled.
  let nextTitle: string | undefined;
  if (updateTitle) {
    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { title: true },
    });
    const firstUser = nonSystem.find((message) => message.role === "user");
    const firstUserText = firstUser
      ? getMessageText(firstUser).trim()
      : "";

    if (conversation.title === "New Chat" && firstUserText) {
      nextTitle = firstUserText.slice(0, 48);
    }
  }

  await Promise.all([
    ...upserts,
    prisma.conversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: new Date(),
        ...(nextTitle ? { title: nextTitle } : {}),
      },
    }),
  ]);
}
