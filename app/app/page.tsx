import { createConversation } from "@/features/conversation/actions/conversation-actions";
import { redirect } from "next/navigation";

/**
 * New notebook page — immediately creates a DB record and redirects 
 * so the Sidebar has a real ID to attach sources to.
 */
export default async function NewNotebookPage() {
  // Create a blank conversation in the database immediately
  const newNotebook = await createConversation("New Notebook");
  
  // Immediately redirect to the real URL so the Sidebar can mount the Sources panel
  redirect(`/app/c/${newNotebook.id}`);
}