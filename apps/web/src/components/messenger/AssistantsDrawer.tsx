import type {
  BotAssistant,
  BotBinding,
  BotChannel,
  BotModelSelection,
  BotRoutine,
  RuntimeMode,
  ServerProvider,
} from "@t3tools/contracts";
import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import { useGT } from "gt-react";
import {
  ArrowLeftRightIcon,
  BellIcon,
  BotIcon,
  BrainIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderCogIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  SaveIcon,
  SettingsIcon,
  ShieldIcon,
  TrashIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";

import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  type AssistantSubpage,
  JobSubpage,
  MemorySubpage,
  ProfileSubpage,
  RulesSubpage,
  WorkspaceDispatchSubpage,
} from "./AssistantSubpages";
import {
  BotRoutinesTab,
  ProactiveSubpage,
  proactiveSummary,
  RoutineEditorSubpage,
} from "./BotProactiveSubpages";
import { AssistantFace, BotFace, botLook } from "./Faces";
import { FeishuBotPanel, feishuStatusSummary } from "./FeishuBotPanel";
import { usePrimarySettings } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";
import { useFlash } from "./messengerContext";
import { assistantOf, type MxSpace } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";
import { useOpenThread } from "./useOpenThread";

const RUNTIME_MODES: ReadonlyArray<RuntimeMode> = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
];
const RUNTIME_MODE_WORD: Record<RuntimeMode, string> = {
  "approval-required": "每步需确认",
  "auto-accept-edits": "自动接受改动",
  auto: "自动执行",
  "full-access": "完全访问",
};
const FOLLOW_DEFAULT = "__default__";

type RootTab = "detail" | "routines" | "sessions";

interface ArcTabItem {
  readonly id: RootTab;
  readonly label: string;
  readonly dot?: boolean;
  readonly count?: number;
}

function CurvedTabBar(props: {
  readonly items: ReadonlyArray<ArcTabItem>;
  readonly active: RootTab;
  readonly onSelect: (tab: RootTab) => void;
}) {
  const { items, active, onSelect } = props;
  const barRef = useRef<HTMLDivElement | null>(null);
  const pathRef = useRef<SVGPathElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const heightsRef = useRef<Array<number>>([]);
  const animRef = useRef<number>(0);

  const itemCount = items.length;
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.id === active),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs SVG folder-arc path geometry and resize observer with tab DOM layout
  useLayoutEffect(() => {
    const bar = barRef.current;
    const path = pathRef.current;
    if (bar === null || path === null) return;

    const draw = (heights: ReadonlyArray<number>) => {
      const y = 45.4;
      let d = `M0 ${y}`;
      heights.forEach((p, i) => {
        const btn = btnRefs.current[i];
        if (!btn || p <= 0.002) return;
        const l = btn.offsetLeft + 0.5;
        const r = l + btn.offsetWidth - 1;
        const top = y - 43.6 * p;
        const f = 11.5;
        const rad = 12;
        d +=
          ` H${l - f}` +
          ` c${f * 0.58} 0 ${f} ${-f * 0.42 * p} ${f} ${-f * p}` +
          ` V${top + rad * p}` +
          ` c0 ${-rad * 0.58 * p} ${rad * 0.42} ${-rad * p} ${rad} ${-rad * p}` +
          ` H${r - rad}` +
          ` c${rad * 0.58} 0 ${rad} ${rad * 0.42 * p} ${rad} ${rad * p}` +
          ` V${y - f * p}` +
          ` c0 ${f * 0.58 * p} ${f * 0.42} ${f * p} ${f} ${f * p}`;
      });
      path.setAttribute("d", `${d} H${bar.clientWidth}`);
    };

    const prev =
      heightsRef.current.length === itemCount
        ? heightsRef.current.slice()
        : Array.from({ length: itemCount }, (_, i) => (i === activeIndex ? 1 : 0));
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    cancelAnimationFrame(animRef.current);
    const start = performance.now();
    const step = (now: number) => {
      const p = reduce ? 1 : Math.max(0, Math.min(1, (now - start) / 220));
      const next = prev.map((v, i) => {
        const target = i === activeIndex ? 1 : 0;
        const t = i === activeIndex ? Math.max(0, (p - 0.1) / 0.9) : Math.min(1, p / 0.78);
        const ease = t * t * (3 - 2 * t);
        return v + (target - v) * ease;
      });
      heightsRef.current = next;
      draw(next);
      if (p < 1) {
        animRef.current = requestAnimationFrame(step);
      }
    };
    step(start);

    const stopResize = observeResize(bar, () => draw(heightsRef.current));
    return () => {
      cancelAnimationFrame(animRef.current);
      stopResize();
    };
  }, [activeIndex, itemCount]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (items.length <= 1) return;
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") nextIndex = (activeIndex + 1) % items.length;
    else if (event.key === "ArrowLeft") nextIndex = (activeIndex + items.length - 1) % items.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    if (nextIndex === undefined) return;
    const target = items[nextIndex];
    if (!target) return;
    event.preventDefault();
    onSelect(target.id);
    btnRefs.current[nextIndex]?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label="助手设置页签"
      className="mx-botset-arc-tabs"
      onKeyDown={handleKeyDown}
    >
      <svg className="mx-botset-arc-svg" aria-hidden="true">
        <path ref={pathRef} />
      </svg>
      {items.map((item, idx) => {
        const selected = item.id === active;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="mx-botset-arc-tab"
            data-on={selected}
            onClick={() => onSelect(item.id)}
          >
            <span>{item.label}</span>
            {item.dot && <span className="mx-botset-pill-dot" />}
            {item.count !== undefined && item.count > 0 && (
              <span className="mx-botset-arc-count">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function blankAssistant(): BotAssistant {
  return {
    id: `a-${Math.random().toString(36).slice(2, 8)}`,
    name: "",
    tagline: "",
    job: "",
    canDispatch: false,
    workspaceRoot: "",
    modelSelection: null,
    runtimeMode: "full-access",
  };
}

function useDispatchSummary(draft: BotAssistant): string {
  const gt = useGT();
  const conc =
    draft.maxConcurrency !== undefined && draft.maxConcurrency > 0
      ? gt`Task limit: ${{ count: draft.maxConcurrency }}`
      : gt`Unlimited parallel tasks`;
  if (!draft.canDispatch) return conc;
  const allow = draft.allowCall ?? [];
  const scope = allow.length > 0 ? `可派 ${allow.length} 位` : "可派全部";
  return `${scope} · ${conc}`;
}

function AssistantEditor(props: {
  readonly space: MxSpace;
  readonly botSpace: BotSpaceConnection;
  readonly assistant: BotAssistant | null;
  readonly assistants: ReadonlyArray<BotAssistant>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly channels: ReadonlyArray<BotChannel>;
  readonly bindings: ReadonlyArray<BotBinding>;
  readonly initialRoutineId?: string | undefined;
  readonly onShowList: () => void;
  readonly onCreatedAssistant?: ((assistantId: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const { assistant: base } = props;
  const isNew = base === null;
  const flash = useFlash();
  const openThread = useOpenThread();
  const [draft, setDraft] = useState<BotAssistant>(() => base ?? blankAssistant());
  const dispatch = useDispatchSummary(draft);
  const savedNotesRaw = base === null ? "" : (props.botSpace.snapshot?.notes?.[base.id] ?? "");
  const memoryHistory =
    base === null ? [] : (props.botSpace.snapshot?.memoryHistory?.[base.id] ?? []);
  const [editedNotes, setEditedNotes] = useState<string | null>(null);
  const notesRaw = editedNotes ?? savedNotesRaw;
  const initialRoutine =
    !isNew && props.initialRoutineId !== undefined
      ? ((props.botSpace.snapshot?.routines ?? []).find(
          (routine) => routine.id === props.initialRoutineId && routine.assistantId === base.id,
        ) ?? null)
      : null;
  const [tab, setTab] = useState<RootTab>(() =>
    !isNew && props.initialRoutineId !== undefined ? "routines" : "detail",
  );
  const [subpage, setSubpage] = useState<AssistantSubpage | null>(() =>
    isNew ? "profile" : initialRoutine !== null ? "routine-edit" : null,
  );
  const [editingRoutine, setEditingRoutine] = useState<BotRoutine | null>(() => initialRoutine);
  const [saving, setSaving] = useState(false);
  const [savingMemorySetting, setSavingMemorySetting] = useState(false);
  const [savingMemoryTidyModel, setSavingMemoryTidyModel] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [tidyingNotes, setTidyingNotes] = useState(false);
  const [undoingHistoryId, setUndoingHistoryId] = useState<string | null>(null);
  const [badgeSwingTick, setBadgeSwingTick] = useState(0);
  const look = botLook(draft.id, draft.avatarInk, draft.avatarShape);
  const workspaceShort =
    draft.workspaceRoot.trim() !== ""
      ? (draft.workspaceRoot.trim().split(/[/\\]/).filter(Boolean).pop() ??
        draft.workspaceRoot.trim())
      : "独立工作目录";
  const globalBackgroundModel = usePrimarySettings((settings) => settings.backgroundModelSelection);
  const inheritedBackgroundModel: BotModelSelection | null =
    props.botSpace.snapshot?.proactive?.backgroundModel ??
    (globalBackgroundModel !== null
      ? {
          instanceId: globalBackgroundModel.instanceId,
          model: globalBackgroundModel.model,
          ...(globalBackgroundModel.options === undefined
            ? {}
            : { options: globalBackgroundModel.options }),
        }
      : null);

  const usable = props.providers.filter((provider) => provider.enabled && provider.installed);
  const selection = draft.modelSelection;
  const provider =
    selection === null
      ? undefined
      : usable.find((candidate) => candidate.instanceId === selection.instanceId);
  const selectedModel =
    selection === null
      ? undefined
      : provider?.models.find((model) => model.slug === selection.model);
  const reasoningDescriptor = selectedModel?.capabilities?.optionDescriptors?.find(
    (descriptor): descriptor is Extract<typeof descriptor, { type: "select" }> =>
      descriptor.type === "select" && isReasoningControl(descriptor),
  );
  const reasoningChoices = reasoningDescriptor
    ? selectableProviderOptionChoices(reasoningDescriptor)
    : [];
  const reasoningValue =
    selection !== null && Array.isArray(selection.options)
      ? selection.options.find(
          (option) => option.id === reasoningDescriptor?.id && typeof option.value === "string",
        )?.value
      : undefined;
  const modes = provider?.supportedRuntimeModes ?? RUNTIME_MODES;
  const name = draft.name.trim();
  const idOkay = /^[a-zA-Z0-9_-]{1,64}$/.test(draft.id);
  const canSave = name !== "" && idOkay && (isNew || draft.id === base.id);
  const ownBindings = props.bindings.filter((binding) => binding.assistantId === draft.id);
  const ownRoutines = (props.botSpace.snapshot?.routines ?? []).filter(
    (routine) => routine.assistantId === draft.id,
  );
  const activeRoutinesCount = ownRoutines.filter((routine) => routine.enabled).length;
  const rulesCount = (draft.ways?.length ?? 0) + (draft.rules?.length ?? 0);
  const feishu = props.botSpace.snapshot?.feishu;
  const feishuLabel =
    feishu?.configured && feishu.assistantId === draft.id
      ? `飞书 · ${feishuStatusSummary(feishu)}`
      : feishu?.configured
        ? "飞书（已绑其他助手）"
        : "未接入";

  const set = <Key extends keyof BotAssistant>(key: Key, value: BotAssistant[Key]) =>
    setDraft((current) => {
      if (value === undefined) {
        const next = { ...current };
        delete next[key];
        return next;
      }
      return { ...current, [key]: value };
    });

  const setReasoning = (value: string) => {
    if (selection === null || reasoningDescriptor === undefined) return;
    const currentOptions = Array.isArray(selection.options) ? selection.options : [];
    const options = currentOptions.filter((option) => option.id !== reasoningDescriptor.id);
    if (value !== FOLLOW_DEFAULT) options.push({ id: reasoningDescriptor.id, value });
    if (options.length > 0) {
      set("modelSelection", { ...selection, options });
      return;
    }
    const { options: _removedOptions, ...selectionWithoutOptions } = selection;
    set("modelSelection", selectionWithoutOptions);
  };

  const save = async () => {
    setSaving(true);
    const failure = await props.botSpace.command({
      type: "saveAssistant",
      assistant: { ...draft, name },
    });
    setSaving(false);
    if (failure !== null) {
      flash(`保存失败：${failure}`);
      return;
    }
    flash("已保存助手设置");
    if (isNew) {
      if (props.onCreatedAssistant !== undefined) {
        props.onCreatedAssistant(draft.id);
      } else {
        props.onShowList();
      }
    }
  };

  const remove = async () => {
    if (base === null) return;
    const failure = await props.botSpace.command({ type: "deleteAssistant", id: base.id });
    if (failure !== null) {
      flash(`删除失败：${failure}`);
      return;
    }
    flash(`已删除「${base.name}」`);
    props.onShowList();
  };

  const saveNotes = async (rawOverride?: string) => {
    if (base === null) return;
    setSavingNotes(true);
    const err = await props.botSpace.command({
      type: "saveNotes",
      assistantId: base.id,
      raw: rawOverride ?? notesRaw,
    });
    setSavingNotes(false);
    if (err !== null) {
      flash(`保存笔记失败：${err}`);
      return;
    }
    setEditedNotes(null);
    flash("已保存跨会话笔记");
  };

  const undoHistory = async (historyId: string) => {
    if (base === null) return;
    setUndoingHistoryId(historyId);
    const err = await props.botSpace.command({
      type: "undoMemoryChange",
      assistantId: base.id,
      historyId,
    });
    setUndoingHistoryId(null);
    if (err !== null) {
      flash(`撤销失败：${err}`);
      return;
    }
    setEditedNotes(null);
    flash("已撤销该次记忆变更");
  };

  const toggleMemoryEnabled = async (next: boolean) => {
    set("memoryEnabled", next ? undefined : false);
    if (base === null) return;
    setSavingMemorySetting(true);
    const nextAssistant: BotAssistant = next
      ? (() => {
          const copy = { ...draft, name: name || base.name };
          delete copy.memoryEnabled;
          return copy;
        })()
      : { ...draft, name: name || base.name, memoryEnabled: false };
    const err = await props.botSpace.command({
      type: "saveAssistant",
      assistant: nextAssistant,
    });
    setSavingMemorySetting(false);
    if (err !== null) {
      set("memoryEnabled", draft.memoryEnabled);
      flash(`保存失败：${err}`);
      return;
    }
    flash(next ? "已开启跨会话记忆" : "已关闭跨会话记忆");
  };

  const changeMemoryTidyModel = async (next: BotModelSelection | null) => {
    const previous = draft.memoryTidyModel;
    set("memoryTidyModel", next ?? undefined);
    if (base === null) return;
    setSavingMemoryTidyModel(true);
    const nextAssistant: BotAssistant =
      next === null
        ? (() => {
            const copy = { ...draft, name: name || base.name };
            delete copy.memoryTidyModel;
            return copy;
          })()
        : { ...draft, name: name || base.name, memoryTidyModel: next };
    const err = await props.botSpace.command({
      type: "saveAssistant",
      assistant: nextAssistant,
    });
    setSavingMemoryTidyModel(false);
    if (err !== null) {
      set("memoryTidyModel", previous);
      flash(`保存失败：${err}`);
      return;
    }
    flash(next === null ? "整理任务已恢复跟随后台模型" : "已更新整理模型");
  };

  const tidyNotes = async () => {
    if (base === null) return;
    setTidyingNotes(true);
    const err = await props.botSpace.command({
      type: "tidyMemory",
      assistantId: base.id,
    });
    setTidyingNotes(false);
    if (err !== null) {
      flash(`整理失败：${err}`);
      return;
    }
    setEditedNotes(null);
    flash("已开始在后台整理跨会话记忆，完成后将自动更新");
  };

  const cycleRuntimeMode = () => {
    if (modes.length <= 1) return;
    const idx = modes.indexOf(draft.runtimeMode);
    const nextMode = modes[(idx + 1) % modes.length] ?? modes[0]!;
    set("runtimeMode", nextMode);
    setBadgeSwingTick((tick) => tick + 1);
  };

  const tabItems: ReadonlyArray<ArcTabItem> = isNew
    ? [{ id: "detail", label: "详情" }]
    : [
        { id: "detail", label: "详情" },
        { id: "routines", label: "例行", dot: activeRoutinesCount > 0 },
        { id: "sessions", label: "会话", count: ownBindings.length },
      ];

  return (
    <>
      <div className="mx-botset-top">
        {subpage !== null ? (
          <button
            type="button"
            className="mx-botset-back"
            onClick={() => {
              setSubpage(null);
              setEditingRoutine(null);
            }}
          >
            <ChevronLeftIcon style={{ width: 16, height: 16 }} />
            <span>{subpage === "routine-edit" ? "例行" : "详情"}</span>
          </button>
        ) : (
          <div className="mx-botset-title-wrap mx-mobile-only-flex">
            <button
              type="button"
              className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
              aria-label="返回"
              onClick={props.onClose}
            >
              <ChevronLeftIcon />
            </button>
            <span className="mx-botset-nav-title">{isNew ? "新建助手" : "助手设置"}</span>
          </div>
        )}
        <div className="mx-botset-circles">
          <button
            type="button"
            className="mx-botset-circle"
            aria-label="全部助手"
            data-tip="切换助手"
            onClick={props.onShowList}
          >
            <ArrowLeftRightIcon />
          </button>
          <button
            type="button"
            className="mx-botset-circle"
            data-on={subpage === "profile"}
            aria-label="外观与身份"
            data-tip="外观与身份"
            onClick={() => setSubpage(subpage === "profile" ? null : "profile")}
          >
            <SettingsIcon />
          </button>
          <button
            type="button"
            className="mx-botset-circle mx-desktop-only-action"
            aria-label="关闭面板"
            data-tip="关闭"
            onClick={props.onClose}
          >
            <XIcon />
          </button>
        </div>
      </div>

      <div className="mx-botset-scroll" data-root={subpage === null ? "true" : undefined}>
        {subpage === null ? (
          <>
            <div className="mx-botset-hero">
              <div
                key={badgeSwingTick}
                className={
                  badgeSwingTick > 0
                    ? "mx-botset-badge-rig mx-botset-badge-swing"
                    : "mx-botset-badge-rig"
                }
                style={{ "--mx-badge-ink": look.ink } as CSSProperties}
              >
                <div className="mx-botset-clip-bar" aria-hidden="true">
                  <i />
                  <span>TRIMA // PASS</span>
                  <i />
                </div>

                <div className="mx-botset-acrylic">
                  <div className="mx-botset-acrylic-inner">
                    <div className="mx-botset-badge-head">
                      <span className="mx-botset-trima-mark">
                        <svg width="16" height="14" viewBox="0 0 16 14" fill="none" aria-hidden>
                          <rect
                            x="1"
                            y="1.5"
                            width="14"
                            height="11"
                            rx="5.5"
                            stroke="currentColor"
                            strokeWidth="1.5"
                          />
                          <ellipse cx="5.8" cy="7" rx="1.35" ry="2.35" fill="currentColor" />
                          <ellipse cx="10.2" cy="7" rx="1.35" ry="2.35" fill="currentColor" />
                        </svg>
                        <span>TRIMA</span>
                      </span>
                    </div>

                    <div className="mx-botset-badge-body">
                      <div className="mx-botset-badge-info">
                        <div className="mx-botset-name">{draft.name || "未命名助手"}</div>
                        <div className="mx-botset-tag">{draft.tagline || "点击头像编辑简介"}</div>
                        <div className="mx-botset-badge-code">
                          ID: {draft.id} · {workspaceShort}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="mx-botset-avbtn"
                        aria-label="更换头像与名称"
                        onClick={() => setSubpage("profile")}
                      >
                        <BotFace
                          seed={draft.id}
                          ink={draft.avatarInk}
                          shape={draft.avatarShape}
                          eyes={draft.avatarEyes}
                          emoji={draft.avatarEmoji}
                          image={draft.avatarImage}
                          size={54}
                        />
                        <span className="mx-botset-avdot">
                          <PencilIcon />
                        </span>
                      </button>
                    </div>

                    <div className="mx-botset-badge-perf" aria-hidden="true" />

                    <button
                      type="button"
                      className="mx-botset-chip-bar"
                      aria-label={`切换运行权限，当前：${RUNTIME_MODE_WORD[draft.runtimeMode]}`}
                      onClick={cycleRuntimeMode}
                    >
                      <span className="mx-botset-chip-left">
                        <span className="mx-botset-ic-chip" aria-hidden="true" />
                        <span>运行权限</span>
                      </span>
                      <span className="mx-botset-chip-right">
                        <span>{RUNTIME_MODE_WORD[draft.runtimeMode]}</span>
                        <ChevronsUpDownIcon className="mx-botset-chip-chev" aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <CurvedTabBar items={tabItems} active={tab} onSelect={setTab} />

            <div className="mx-botset-panel">
              {tab === "detail" && (
                <div className="mx-botset-sections">
                  <div className="mx-botset-section">
                    <div className="mx-botset-section-label">模型与权限</div>
                    <div className="mx-botset-group">
                      <div className="mx-botset-row mx-botset-row-static">
                        {provider !== undefined ? (
                          <ProviderInstanceIcon
                            driverKind={provider.driver}
                            displayName={provider.displayName ?? provider.instanceId}
                            accentColor={provider.accentColor}
                            acpRegistryIconUrl={provider.iconUrl}
                            className="mx-botset-ic"
                            iconClassName="size-4"
                            indicatorBackground="var(--mx-panel)"
                          />
                        ) : (
                          <BotIcon className="mx-botset-ic" />
                        )}
                        <span className="mx-botset-lbl">模型提供方</span>
                        <span className="mx-botset-sel-wrap">
                          <select
                            className="mx-botset-sel"
                            value={selection?.instanceId ?? FOLLOW_DEFAULT}
                            onChange={(event) => {
                              const value = event.target.value;
                              if (value === FOLLOW_DEFAULT) {
                                set("modelSelection", null);
                                return;
                              }
                              const nextProvider = usable.find(
                                (candidate) => candidate.instanceId === value,
                              );
                              const defaultModel =
                                nextProvider?.models.find((model) => model.isDefault)?.slug ??
                                nextProvider?.models[0]?.slug ??
                                "";
                              if (defaultModel !== "") {
                                set("modelSelection", { instanceId: value, model: defaultModel });
                              }
                            }}
                          >
                            <option value={FOLLOW_DEFAULT}>跟随默认</option>
                            {usable.map((candidate) => (
                              <option key={candidate.instanceId} value={candidate.instanceId}>
                                {candidate.displayName ?? candidate.instanceId}
                              </option>
                            ))}
                          </select>
                          <ChevronsUpDownIcon className="mx-botset-sel-chev" aria-hidden="true" />
                        </span>
                      </div>

                      {provider !== undefined && selection !== null && (
                        <div className="mx-botset-row mx-botset-row-static">
                          <ProviderInstanceIcon
                            driverKind={provider.driver}
                            displayName={provider.displayName ?? provider.instanceId}
                            accentColor={provider.accentColor}
                            acpRegistryIconUrl={provider.iconUrl}
                            className="mx-botset-ic"
                            iconClassName="size-4"
                            indicatorBackground="var(--mx-panel)"
                          />
                          <span className="mx-botset-lbl">模型</span>
                          <span className="mx-botset-sel-wrap">
                            <select
                              className="mx-botset-sel"
                              value={selection.model}
                              onChange={(event) =>
                                set("modelSelection", {
                                  instanceId: selection.instanceId,
                                  model: event.target.value,
                                })
                              }
                            >
                              {provider.models.map((model) => (
                                <option key={model.slug} value={model.slug}>
                                  {model.name}
                                </option>
                              ))}
                            </select>
                            <ChevronsUpDownIcon className="mx-botset-sel-chev" aria-hidden="true" />
                          </span>
                        </div>
                      )}

                      {provider !== undefined && selection !== null && reasoningDescriptor && (
                        <div className="mx-botset-row mx-botset-row-static">
                          <BrainIcon className="mx-botset-ic" />
                          <span className="mx-botset-lbl">思考程度</span>
                          <span className="mx-botset-sel-wrap">
                            <select
                              className="mx-botset-sel"
                              aria-label="思考程度"
                              value={reasoningValue ?? FOLLOW_DEFAULT}
                              onChange={(event) => setReasoning(event.target.value)}
                            >
                              <option value={FOLLOW_DEFAULT}>跟随默认</option>
                              {reasoningChoices.map((choice) => (
                                <option key={choice.id} value={choice.id}>
                                  {choice.label}
                                </option>
                              ))}
                            </select>
                            <ChevronsUpDownIcon className="mx-botset-sel-chev" aria-hidden="true" />
                          </span>
                        </div>
                      )}

                      <div className="mx-botset-row mx-botset-row-static">
                        <ShieldIcon className="mx-botset-ic" />
                        <span className="mx-botset-lbl">运行权限</span>
                        <span className="mx-botset-sel-wrap">
                          <select
                            className="mx-botset-sel"
                            value={draft.runtimeMode}
                            onChange={(event) =>
                              set("runtimeMode", event.target.value as RuntimeMode)
                            }
                          >
                            {modes.map((mode) => (
                              <option key={mode} value={mode}>
                                {RUNTIME_MODE_WORD[mode]}
                              </option>
                            ))}
                          </select>
                          <ChevronsUpDownIcon className="mx-botset-sel-chev" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mx-botset-section">
                    <div className="mx-botset-section-label">能力与配置</div>
                    <div className="mx-botset-group">
                      <button
                        type="button"
                        className="mx-botset-row"
                        onClick={() => setSubpage("job")}
                      >
                        <FileTextIcon className="mx-botset-ic" />
                        <span className="mx-botset-lbl">职责说明</span>
                        <span className="mx-botset-val">
                          {draft.job.trim() !== "" ? `${draft.job.trim().length} 字` : "未填写"}
                        </span>
                        <ChevronRightIcon className="mx-botset-chev" />
                      </button>

                      <button
                        type="button"
                        className="mx-botset-row"
                        onClick={() => setSubpage("rules")}
                      >
                        <ZapIcon className="mx-botset-ic" />
                        <span className="mx-botset-lbl">做法与规矩</span>
                        <span className="mx-botset-val">
                          {rulesCount > 0 ? `${rulesCount} 条` : "还没有"}
                        </span>
                        <ChevronRightIcon className="mx-botset-chev" />
                      </button>

                      {!isNew && (
                        <button
                          type="button"
                          className="mx-botset-row"
                          onClick={() => setSubpage("memory")}
                        >
                          <BrainIcon className="mx-botset-ic" />
                          <span className="mx-botset-lbl">它记住了什么</span>
                          <span className="mx-botset-val">
                            {draft.memoryEnabled === false
                              ? "已关闭"
                              : notesRaw.trim() !== ""
                                ? "已记录"
                                : "还没有"}
                          </span>
                          <ChevronRightIcon className="mx-botset-chev" />
                        </button>
                      )}

                      {!isNew && (
                        <button
                          type="button"
                          className="mx-botset-row"
                          onClick={() => setSubpage("proactive")}
                        >
                          <BellIcon className="mx-botset-ic" />
                          <span className="mx-botset-lbl">主动提醒与任务接管</span>
                          <span className="mx-botset-val">
                            {proactiveSummary(props.botSpace.snapshot?.proactive)}
                          </span>
                          <ChevronRightIcon className="mx-botset-chev" />
                        </button>
                      )}

                      <button
                        type="button"
                        className="mx-botset-row"
                        onClick={() => setSubpage("workspace")}
                      >
                        <FolderCogIcon className="mx-botset-ic" />
                        <span className="mx-botset-lbl">工作目录与调度</span>
                        <span className="mx-botset-val">{dispatch}</span>
                        <ChevronRightIcon className="mx-botset-chev" />
                      </button>

                      {!isNew && (
                        <button
                          type="button"
                          className="mx-botset-row"
                          onClick={() => setSubpage("connect")}
                        >
                          <PlugIcon className="mx-botset-ic" />
                          <span className="mx-botset-lbl">外部接入</span>
                          <span className="mx-botset-val">{feishuLabel}</span>
                          <ChevronRightIcon className="mx-botset-chev" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === "routines" && !isNew && (
                <BotRoutinesTab
                  assistantId={base.id}
                  botSpace={props.botSpace}
                  channels={props.channels}
                  onCreate={() => {
                    setEditingRoutine(null);
                    setSubpage("routine-edit");
                  }}
                  onEdit={(routine) => {
                    setEditingRoutine(routine);
                    setSubpage("routine-edit");
                  }}
                />
              )}

              {tab === "sessions" && !isNew && (
                <div className="mx-botset-sections">
                  {ownBindings.length === 0 ? (
                    <div className="px-2 py-3 text-xs text-muted-foreground">
                      暂无已关联的频道会话
                    </div>
                  ) : (
                    <div className="mx-botset-group">
                      {ownBindings.map((binding) => {
                        const channel = props.channels.find(
                          (candidate) => candidate.id === binding.channelId,
                        );
                        return (
                          <button
                            key={`${binding.channelId}:${binding.threadId}`}
                            type="button"
                            className="mx-botset-row"
                            onClick={() => openThread(binding.threadId)}
                          >
                            <span className="mx-botset-lbl">
                              {channel?.name ?? binding.channelId}
                            </span>
                            <ExternalLinkIcon className="mx-botset-chev" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        ) : subpage === "profile" ? (
          <ProfileSubpage draft={draft} isNew={isNew} set={set} onError={flash} />
        ) : subpage === "job" ? (
          <JobSubpage draft={draft} set={set} />
        ) : subpage === "rules" ? (
          <RulesSubpage draft={draft} set={set} />
        ) : subpage === "memory" ? (
          <MemorySubpage
            memoryEnabled={draft.memoryEnabled !== false}
            savingMemorySetting={savingMemorySetting}
            providers={props.providers}
            memoryTidyModel={draft.memoryTidyModel ?? null}
            inheritedBackgroundModel={inheritedBackgroundModel}
            savingMemoryTidyModel={savingMemoryTidyModel}
            tidyingNotes={tidyingNotes}
            notesRaw={notesRaw}
            savingNotes={savingNotes}
            memoryHistory={memoryHistory}
            undoingHistoryId={undoingHistoryId}
            onToggleMemory={(next) => void toggleMemoryEnabled(next)}
            onChangeMemoryTidyModel={(next) => void changeMemoryTidyModel(next)}
            onTidyNotes={() => void tidyNotes()}
            onChange={setEditedNotes}
            onSaveNotes={(rawOverride) => void saveNotes(rawOverride)}
            onUndoHistory={(historyId) => void undoHistory(historyId)}
          />
        ) : subpage === "proactive" ? (
          <ProactiveSubpage botSpace={props.botSpace} providers={props.providers} />
        ) : subpage === "connect" && !isNew ? (
          <FeishuBotPanel
            botSpace={props.botSpace}
            assistantId={base.id}
            assistants={props.assistants}
            feishu={props.botSpace.snapshot?.feishu}
          />
        ) : subpage === "routine-edit" && !isNew ? (
          <RoutineEditorSubpage
            assistantId={base.id}
            routine={editingRoutine}
            channels={props.channels}
            botSpace={props.botSpace}
            onDone={() => {
              setEditingRoutine(null);
              setSubpage(null);
              setTab("routines");
            }}
          />
        ) : (
          <WorkspaceDispatchSubpage
            draft={draft}
            assistants={props.assistants}
            space={props.space}
            set={set}
          />
        )}
      </div>

      {subpage !== "memory" &&
        subpage !== "proactive" &&
        subpage !== "connect" &&
        subpage !== "routine-edit" && (
          <div className="mx-botset-foot">
            <div>
              {!isNew && base.builtin !== true && (
                <button
                  type="button"
                  className="mx-head-btn mx-botset-del-btn"
                  onClick={() => void remove()}
                >
                  <TrashIcon style={{ width: 13, height: 13 }} />
                  删除
                </button>
              )}
            </div>
            <button
              type="button"
              className="mx-head-btn"
              data-on
              disabled={!canSave || saving}
              onClick={() => void save()}
            >
              <SaveIcon style={{ width: 13, height: 13 }} />
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        )}
    </>
  );
}

/** Right drawer for listing and editing space assistants (model, workspace, permissions). */
export function AssistantsDrawer(props: {
  readonly space: MxSpace;
  readonly botSpace: BotSpaceConnection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly activeAssistantId?: string | undefined;
  readonly initialRoutineId?: string | undefined;
  /** The address asks for the blank assistant form, whichever view the drawer was on. */
  readonly createAssistant?: boolean | undefined;
  /** Leave the create address so closing the form does not re-open it. */
  readonly onLeaveCreate: () => void;
  readonly onCreatedAssistant?: ((assistantId: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const snapshot = props.botSpace.snapshot;
  const [editing, setEditing] = useState<string | "new" | null>(props.activeAssistantId ?? null);
  const shown = props.createAssistant === true ? "new" : editing;
  const assistants = snapshot?.assistants ?? [];
  const selected =
    shown === null || shown === "new"
      ? null
      : (assistants.find((assistant) => assistant.id === shown) ?? null);
  const leaveEditor = () => {
    setEditing(null);
    if (props.createAssistant === true) props.onLeaveCreate();
  };

  return (
    <aside className="mx-drawer" data-kind="tasks" aria-label="助手设置">
      {snapshot === null ? (
        <>
          <div className="mx-botset-top">
            <div className="mx-botset-title-wrap">
              <button
                type="button"
                className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
                aria-label="返回"
                onClick={props.onClose}
              >
                <ChevronLeftIcon />
              </button>
              <span className="mx-botset-nav-title">助手设置</span>
            </div>
            <div className="mx-botset-circles">
              <button
                type="button"
                className="mx-botset-circle mx-desktop-only-action"
                aria-label="关闭面板"
                onClick={props.onClose}
              >
                <XIcon />
              </button>
            </div>
          </div>
          <div className="mx-tasks-body">
            <div className="mx-section">演示模式下不能修改助手</div>
          </div>
        </>
      ) : shown !== null ? (
        <AssistantEditor
          key={`${shown}:${props.initialRoutineId ?? ""}`}
          space={props.space}
          botSpace={props.botSpace}
          assistant={selected}
          assistants={assistants}
          providers={props.providers}
          channels={snapshot.channels}
          bindings={snapshot.bindings}
          initialRoutineId={props.initialRoutineId}
          onShowList={leaveEditor}
          onCreatedAssistant={props.onCreatedAssistant}
          onClose={props.onClose}
        />
      ) : (
        <>
          <div className="mx-botset-top">
            <div className="mx-botset-title-wrap">
              <button
                type="button"
                className="mx-icon-btn mx-mobile-only-btn mx-mobile-back-btn"
                aria-label="返回"
                onClick={props.onClose}
              >
                <ChevronLeftIcon />
              </button>
              <span className="mx-botset-nav-title">助手 {assistants.length}</span>
            </div>
            <div className="mx-botset-circles">
              <button type="button" className="mx-head-btn" onClick={() => setEditing("new")}>
                <PlusIcon style={{ width: 13, height: 13 }} />
                新建
              </button>
              <button
                type="button"
                className="mx-botset-circle mx-desktop-only-action"
                aria-label="关闭面板"
                onClick={props.onClose}
              >
                <XIcon />
              </button>
            </div>
          </div>
          <div className="mx-tasks-body mx-botset-list-body">
            <div className="mx-botset-group">
              {assistants.map((assistant) => (
                <button
                  type="button"
                  key={assistant.id}
                  className="mx-task-row mx-botset-list-row"
                  onClick={() => setEditing(assistant.id)}
                >
                  <AssistantFace assistant={assistantOf(props.space, assistant.id)} size={32} />
                  <span className="mx-task-row-main">
                    <span className="mx-task-row-top">
                      <span>{assistant.name}</span>
                      <time>{assistant.canDispatch ? "可派活" : "执行"}</time>
                    </span>
                    <span className="mx-task-row-sub">
                      <span>
                        {assistant.modelSelection === null
                          ? "默认模型"
                          : `${assistant.modelSelection.instanceId} / ${assistant.modelSelection.model}`}
                        {snapshot.feishu?.configured && snapshot.feishu.assistantId === assistant.id
                          ? ` · 飞书（${feishuStatusSummary(snapshot.feishu)}）`
                          : ""}
                      </span>
                    </span>
                  </span>
                  <ChevronRightIcon className="mx-botset-chev mx-mobile-only-inline" />
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
