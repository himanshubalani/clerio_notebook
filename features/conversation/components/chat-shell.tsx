"use client";

import { AppSidebar } from "@/features/conversation/components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { ActiveNotebookProvider } from "@/features/conversation/context/active-notebook-context";

/**
 * Full-viewport shell: collapsible notebook sidebar + main content area.
 */
export function ChatShell({ children }: { children: React.ReactNode }) {
  return (
    <ActiveNotebookProvider>
      <SidebarProvider
        className="h-full"
        style={{
          ["--sidebar-width" as any]: "42rem",
          ["--sidebar-width-icon" as any]: "4rem",
        }}
      >
        <AppSidebar />
        <SidebarInset className="h-full overflow-hidden">
          {children}
        </SidebarInset>
      </SidebarProvider>
    </ActiveNotebookProvider>
  );
}
