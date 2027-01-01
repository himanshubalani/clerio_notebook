"use client";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/features/conversation/utils/query-keys";
import { useRef, useState } from "react";
import { SiYoutube } from "react-icons/si";
import {
  PlusIcon,
  FileTextIcon,
  GlobeIcon,
  FileIcon,
  Loader2Icon,
  Check,
  XCircleIcon,
  Trash2Icon,
  UploadCloudIcon,
  LinkIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  SidebarGroup, 
  SidebarGroupLabel, 
  SidebarGroupContent, 
  SidebarMenu, 
  SidebarMenuItem, 
  SidebarMenuButton, 
  SidebarMenuAction 
} from "@/components/ui/sidebar";
import { useSources, useDeleteSource } from "@/features/sources/hooks/use-sources";
import type { SourceItem } from "@/features/sources/actions/sources-actions";
import { cn } from "@/lib/utils";

const SOURCE_TYPE_ICONS: Record<string, React.ElementType> = {
  pdf: FileTextIcon,
  youtube: SiYoutube,
  website: GlobeIcon,
  text: FileIcon,
  vtt: FileTextIcon,
  ppt: FileTextIcon,
};

function StatusBadge({ status }: { status: string }) {
  if (status === "INDEXING") return <Loader2Icon className="animate-spin text-blue-500 shrink-0" size={14} />;
  if (status === "FAILED") return <XCircleIcon className="text-destructive shrink-0" size={14} />;
  return <Check className="text-green-500 shrink-0" size={14} />;
}

// ─── Add Source Dialog ────────────────────────────────────────────────────────

type AddSourceDialogProps = {
  conversationId: string;
  onClose: () => void;
};

function AddSourceDialog({ conversationId, onClose }: AddSourceDialogProps) {
  const queryClient = useQueryClient();
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [activeTab, setActiveTab] = useState<"file" | "youtube" | "website">("file");
  const fileRef = useRef<HTMLInputElement>(null);

  const acceptedTypes = ".pdf,.txt,.vtt,.ppt,.pptx,.md";

  async function uploadFile(file: File) {
    setIsUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("conversationId", conversationId);

      const res = await fetch("/api/sources/upload", { method: "POST", body: form });

      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Upload failed");
      }
      
      queryClient.invalidateQueries({ queryKey: queryKeys.sources.byConversation(conversationId) });
      toast.success(`"${file.name}" is being indexed`);
      onClose();
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : err));
    } finally {
      setIsUploading(false);
    }
  }

  async function submitYoutube() {
    if (!youtubeUrl.trim()) return;
    setIsUploading(true);
    try {
      const res = await fetch("/api/sources/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: youtubeUrl, conversationId }),
      });

      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Failed to add YouTube source");
      }

      queryClient.invalidateQueries({ queryKey: queryKeys.sources.byConversation(conversationId) });
      toast.success("YouTube video is being indexed");
      onClose();
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : err));
    } finally {
      setIsUploading(false);
    }
  }

  async function submitWebsite() {
    if (!websiteUrl.trim()) return;
    setIsUploading(true);
    try {
      const res = await fetch("/api/sources/website", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: websiteUrl, conversationId }),
      });

      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Failed to add website");
      }

      queryClient.invalidateQueries({ queryKey: queryKeys.sources.byConversation(conversationId) });
      toast.success("Website is being indexed");
      onClose();
    } catch (err) {
      toast.error(String(err instanceof Error ? err.message : err));
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 rounded-lg bg-muted p-1">
        {(["file", "youtube", "website"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === tab ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {tab === "file" ? "File" : tab === "youtube" ? "YouTube" : "Website"}
          </button>
        ))}
      </div>

      {activeTab === "file" && (
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => { e.preventDefault(); setIsDragging(false); const file = e.dataTransfer.files[0]; if (file) void uploadFile(file); }}
          onClick={() => fileRef.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 transition-colors",
            isDragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/50"
          )}
        >
          <UploadCloudIcon className="size-10 text-muted-foreground" />
          <div className="text-center">
            <p className="text-sm font-medium">Drop file here or click to browse</p>
            <p className="mt-1 text-xs text-muted-foreground">PDF, TXT, VTT, PPT/PPTX, Markdown</p>
          </div>
          {isUploading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="animate-spin size-4" /> Uploading…
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept={acceptedTypes}
            className="hidden"
            onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadFile(file); }}
          />
        </div>
      )}

      {activeTab === "youtube" && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2">
            <SiYoutube className="size-4 text-red-500 shrink-0" />
            <input
              type="url"
              placeholder="https://youtube.com/watch?v=..."
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              className="flex-1 bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <Button onClick={() => void submitYoutube()} disabled={!youtubeUrl.trim() || isUploading} className="w-full">
            {isUploading ? <><Loader2Icon className="animate-spin size-4" /> Adding…</> : "Add YouTube video"}
          </Button>
        </div>
      )}

      {activeTab === "website" && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2">
            <LinkIcon className="size-4 text-muted-foreground shrink-0" />
            <input
              type="url"
              placeholder="https://example.com/article"
              value={websiteUrl}
              onChange={(e) => setWebsiteUrl(e.target.value)}
              className="flex-1 bg-transparent text-sm placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <Button onClick={() => void submitWebsite()} disabled={!websiteUrl.trim() || isUploading} className="w-full">
            {isUploading ? <><Loader2Icon className="animate-spin size-4" /> Adding…</> : "Add website"}
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── Source List Item ─────────────────────────────────────────────────────────

function SourceListItem({ source, conversationId }: { source: SourceItem; conversationId: string }) {
  const deleteSource = useDeleteSource(conversationId);
  const Icon = SOURCE_TYPE_ICONS[source.type] ?? FileIcon;

  const displayName =
    source.name.length > 20 ? `${source.name.slice(0, 20)}...` : source.name;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton tooltip={source.name} className="pointer-events-none">
        <Icon className="text-muted-foreground shrink-0" size={14} />
        <span className="truncate flex-1">{displayName}</span>
        <span className="shrink-0 group-hover/menu-item:opacity-0 transition-opacity">
          <StatusBadge status={source.status} />
        </span>
      </SidebarMenuButton>
      <SidebarMenuAction
        showOnHover
        className="pointer-events-auto cursor-pointer text-destructive hover:bg-destructive/10 hover:text-red-600"
        onClick={() => deleteSource.mutate(source.id)}
      >
        <Trash2Icon size={14} />
      </SidebarMenuAction>
    </SidebarMenuItem>
  );
}

// ─── Main SourcesSidebar Component ───────────────────────────────────────────

export function SourcesSidebar({ conversationId }: { conversationId: string }) {
  const [open, setOpen] = useState(false);
  const { data: sources, isLoading } = useSources(conversationId);

  return (
    <SidebarGroup>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* Expanded Header with Plus icon */}
        <SidebarGroupLabel className="flex items-center justify-between group-data-[collapsible=icon]:hidden">
          Sources
          <DialogTrigger className="text-muted-foreground hover:text-foreground cursor-pointer transition-colors p-1 -mr-2 rounded">
            <PlusIcon size={14} />
          </DialogTrigger>
        </SidebarGroupLabel>

        {/* Collapsed Add Source Button (Visible only when sidebar is collapsed) */}
        <SidebarMenu className="hidden group-data-[collapsible=icon]:flex">
          <SidebarMenuItem>
            <DialogTrigger className="w-full">
              <SidebarMenuButton tooltip="Add source">
                <PlusIcon size={16} />
                <span className="group-data-[collapsible=icon]:hidden">Add source</span>
              </SidebarMenuButton>
            </DialogTrigger>
          </SidebarMenuItem>
        </SidebarMenu>

        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a source</DialogTitle>
          </DialogHeader>
          <AddSourceDialog conversationId={conversationId} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>

      {/* Hide source items when collapsed */}
      <SidebarGroupContent className="group-data-[collapsible=icon]:hidden">
        <SidebarMenu>
          {isLoading ? (
            Array.from({ length: 2 }).map((_, i) => (
              <SidebarMenuItem key={i}><Skeleton className="h-8 w-full" /></SidebarMenuItem>
            ))
          ) : !sources?.length ? (
            <p className="text-xs text-muted-foreground px-2 py-2 text-center">No sources yet.</p>
          ) : (
            sources.map((source) => (
              <SourceListItem key={source.id} source={source} conversationId={conversationId} />
            ))
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}