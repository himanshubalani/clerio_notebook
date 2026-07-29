"use client";

import { AppSidebar } from "@/features/conversation/components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

/**
 * Full-viewport shell: collapsible notebook sidebar + main content area.
 */
export function ChatShell({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider
      className="h-full"
      style={{
        // Override the CSS variable to make the sidebar wider for this layout
        // Use a CSS custom property; typed as any to satisfy React.CSSProperties
        ["--sidebar-width" as any]: "42rem",
        ["--sidebar-width-icon" as any]: "4rem",
      }}
    >
      <AppSidebar />
      <SidebarInset className="h-full overflow-hidden">
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}
