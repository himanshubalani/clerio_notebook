import { ConversationView } from "@/features/conversation/components/conversation-view";
import { generateId } from "ai";

/**
 * New notebook page — generates a temporary in-memory ID.
 * Database record is ONLY created when the user uploads a source or sends a message.
 */
export default function NewNotebookPage() {
  const tempId = generateId();

  return (
    <ConversationView
      key={tempId}
      conversationId={tempId}
      initialMessages={[]}
    />
  );
}