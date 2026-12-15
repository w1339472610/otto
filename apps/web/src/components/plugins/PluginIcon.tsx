import type { PluginIconName } from "@t3tools/contracts";
import {
  ActivityIcon,
  BellIcon,
  BookmarkIcon,
  BotIcon,
  CheckSquareIcon,
  CodeIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  GitBranchIcon,
  GlobeIcon,
  KanbanIcon,
  LayersIcon,
  LayoutGridIcon,
  PlusIcon,
  PuzzleIcon,
  RefreshCwIcon,
  StickyNoteIcon,
  TerminalIcon,
  Trash2Icon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";

export function PluginIcon({
  name,
  className = "size-4",
}: {
  readonly name?: PluginIconName | undefined;
  readonly className?: string | undefined;
}) {
  switch (name) {
    case "sticky-note":
      return <StickyNoteIcon className={className} />;
    case "layers":
      return <LayersIcon className={className} />;
    case "kanban":
      return <KanbanIcon className={className} />;
    case "layout-grid":
      return <LayoutGridIcon className={className} />;
    case "terminal":
      return <TerminalIcon className={className} />;
    case "bot":
      return <BotIcon className={className} />;
    case "bookmark":
      return <BookmarkIcon className={className} />;
    case "check-square":
      return <CheckSquareIcon className={className} />;
    case "folder":
      return <FolderIcon className={className} />;
    case "globe":
      return <GlobeIcon className={className} />;
    case "wrench":
      return <WrenchIcon className={className} />;
    case "activity":
      return <ActivityIcon className={className} />;
    case "bell":
      return <BellIcon className={className} />;
    case "file-text":
      return <FileTextIcon className={className} />;
    case "git-branch":
      return <GitBranchIcon className={className} />;
    case "code":
      return <CodeIcon className={className} />;
    case "zap":
      return <ZapIcon className={className} />;
    case "plus":
      return <PlusIcon className={className} />;
    case "trash":
      return <Trash2Icon className={className} />;
    case "refresh":
      return <RefreshCwIcon className={className} />;
    case "external-link":
      return <ExternalLinkIcon className={className} />;
    default:
      return <PuzzleIcon className={className} />;
  }
}
