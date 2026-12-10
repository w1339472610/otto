import type {
  EditorId,
  EnvironmentId,
  PreviewAnnotationPayload,
  ProjectId,
  ProjectScript,
  ScopedThreadRef,
  ThreadLinkedPullRequest,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import { createContext, type ReactNode } from "react";
import { create } from "zustand";

import type { ComposerImageAttachment, DraftId } from "./composerDraftStore";
import type { ShortcutMatchContext } from "./keybindings";
import type { SideChatParentPanel } from "./lib/sideChatPane";
import type { TerminalContextSelection } from "./lib/terminalContext";
import type { PersistentTerminalLaunchContext } from "./components/PersistentThreadTerminals";
import type { PullRequestTabStatusSeed, RightPanelTabsHandle } from "./components/RightPanelTabs";
import type { FileSurfaceWorkspace, RightPanelSurface } from "./rightPanelStore";

/** True when rendered inside the `_chat` layout's global right panel host. */
export const GlobalRightPanelHostContext = createContext(false);

export interface ActiveThreadPanelBridge {
  readonly threadRef: ScopedThreadRef;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  readonly workspaceRoot: string | undefined;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly previewScripts: ReadonlyArray<ProjectScript> | undefined;
  readonly workspaceMutationId: string | null;
  readonly workspaceRevision: string | null;
  readonly availableEditors: ReadonlyArray<EditorId>;
  readonly pendingFileSurfaceIds: ReadonlySet<string>;
  readonly getShortcutContext: () => ShortcutMatchContext;
  readonly onSendAnnotation: (
    annotation: PreviewAnnotationPayload,
    image: ComposerImageAttachment | null,
  ) => void;
  readonly onOpenFile: (relativePath: string, workspace?: FileSurfaceWorkspace) => void;
  readonly onAttachFile?: ((readFile: () => Promise<File>) => Promise<void>) | undefined;
  readonly onFilePendingChange: (relativePath: string, pending: boolean) => void;
  readonly terminalLaunchContext: PersistentTerminalLaunchContext | null;
  readonly onAddTerminalContext: (selection: TerminalContextSelection) => void;
  readonly pullRequest: {
    readonly capabilityKnown: boolean;
    readonly supported: boolean;
    readonly projectId: ProjectId | null;
    readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
    readonly linkedPullRequest: ThreadLinkedPullRequest | null;
    readonly branchPullRequest: ThreadLinkedPullRequest | null | undefined;
    readonly onBack: (() => void) | undefined;
  };
  readonly issuesSupported: boolean;
  readonly sideChatParentPanel: SideChatParentPanel;
  readonly diffAvailable: boolean;
  readonly onDiffPanelOpen: () => void;
  readonly pullRequestAvailable: boolean;
  readonly pullRequestsAvailable: boolean;
  readonly onAddPullRequest: () => void;
  readonly onAddPullRequests: () => void;
  readonly sideChatOffered: boolean;
  readonly sideChatAvailable: boolean;
  readonly sideChatDisabledReason: string | null;
  readonly onAddSideChat: (() => void) | undefined;
  readonly pullRequestStatusSeeds?: Readonly<Record<string, PullRequestTabStatusSeed>>;
  readonly layoutControls?: ReactNode;
  readonly onOpenInMainView: (
    surface: Extract<RightPanelSurface, { kind: "thread" | "linked-thread" }>,
  ) => void;
}

interface GlobalRightPanelBridgeState {
  activeThread: ActiveThreadPanelBridge | null;
  tabsHandle: RightPanelTabsHandle | null;
  setActiveThread: (bridge: ActiveThreadPanelBridge | null) => void;
  clearActiveThread: (threadRef: ScopedThreadRef) => void;
  setTabsHandle: (handle: RightPanelTabsHandle | null) => void;
}

export const useGlobalRightPanelBridge = create<GlobalRightPanelBridgeState>((set) => ({
  activeThread: null,
  tabsHandle: null,
  setActiveThread: (bridge) => set({ activeThread: bridge }),
  clearActiveThread: (threadRef) =>
    set((state) => {
      if (
        state.activeThread === null ||
        state.activeThread.threadRef.environmentId !== threadRef.environmentId ||
        state.activeThread.threadRef.threadId !== threadRef.threadId
      ) {
        return state;
      }
      return { activeThread: null };
    }),
  setTabsHandle: (handle) => set({ tabsHandle: handle }),
}));
