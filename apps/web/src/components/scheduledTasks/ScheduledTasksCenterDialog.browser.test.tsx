import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import {
  type BotAssistant,
  type BotAssistantId,
  type BotChannel,
  type BotRoutine,
  type BotSnapshot,
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { fakeTimers } from "../../../test/render";
import { setScheduledTasksCenterOpen } from "~/state/scheduledTasksCenter";
import { ScheduledTasksCenterDialog } from "./ScheduledTasksCenterDialog";
import { MobileLeftDrawer } from "../mobile/MobileLeftDrawer";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("proj-1");

const mockAssistants: ReadonlyArray<BotAssistant> = [
  {
    id: "mira" as BotAssistantId,
    name: "Mira（主管助手）",
    avatar: "mira",
    role: "主协调与汇报",
    model: null,
    workspaceRoot: "/Volumes/work/t3-mira-bot",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  } as unknown as BotAssistant,
  {
    id: "ops" as BotAssistantId,
    name: "小运（运维值班）",
    avatar: "ops",
    role: "运维巡检",
    model: null,
    workspaceRoot: "/Volumes/work/t3-mira-bot",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  } as unknown as BotAssistant,
];

const mockChannels: ReadonlyArray<BotChannel> = [
  {
    id: "ch-daily",
    name: "研发日报",
    kind: "channel",
    createdAt: "2026-09-01T00:00:00.000Z",
  } as unknown as BotChannel,
  {
    id: "ch-ci",
    name: "CI-构建监控",
    kind: "channel",
    createdAt: "2026-09-01T00:00:00.000Z",
  } as unknown as BotChannel,
];

const mockRoutines: ReadonlyArray<BotRoutine> = [
  {
    id: "r1",
    assistantId: "mira" as BotAssistantId,
    name: "工作日研发早报",
    prompt: "汇总昨日合并的 PR、阻塞中的任务与待拍板事项，整理成 3 条以内要点。",
    scheduleKind: "weekdays",
    time: "09:00",
    quiet: true,
    delivery: "channel",
    deliveryChannelId: "ch-daily",
    syncFeishu: true,
    enabled: true,
    lastStatus: "delivered",
    lastRunAt: "2026-09-02T08:15:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  },
  {
    id: "r2",
    assistantId: "ops" as BotAssistantId,
    name: "长跑任务停顿巡检",
    prompt: "检查后台超过 45 分钟未推进的工作区线程，如有异常中断自动汇报。",
    scheduleKind: "interval",
    intervalMinutes: 30,
    quiet: true,
    delivery: "dm",
    syncFeishu: false,
    enabled: true,
    lastStatus: "silent",
    lastRunAt: "2026-09-02T08:48:00.000Z",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  },
];

const mockTasks: ReadonlyArray<ScheduledTask> = [
  {
    id: ScheduledTaskId.make("ci-watch"),
    title: "CI 失败自动排查",
    prompt: "拉取失败的 workflow 日志，定位根因并给出最小修复建议。",
    enabled: true,
    schedule: { type: "webhook", signature: null },
    projectId,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: "2026-09-02T07:00:00.000Z",
    lastRunStatus: "succeeded",
    lastRunError: null,
    runCount: 4,
    delivery: {
      mode: "channel",
      channelId: "ch-ci",
      syncFeishu: true,
    },
  },
  {
    id: ScheduledTaskId.make("nightly-scan"),
    title: "夜间依赖安全扫描",
    prompt: "运行依赖审计脚本，仅在发现高危漏洞时生成修复补丁并汇报。",
    enabled: false,
    schedule: { type: "fixed_time", timeOfDay: "02:30" },
    projectId,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "auto",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    delivery: null,
  },
];

const mockBotSnapshot: BotSnapshot = {
  seq: 1,
  assistants: mockAssistants,
  channels: mockChannels,
  routines: mockRoutines,
  messages: [],
  tasks: [],
  inbox: [],
  olderMessageCounts: {},
} as unknown as BotSnapshot;

const tasksAtom = Atom.make(AsyncResult.success({ tasks: mockTasks }));
const providersAtom = Atom.make([]);

vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  useEnvironments: () => ({
    environments: [
      {
        environmentId,
        label: "MacBook Pro",
        entry: { enabled: true },
        connection: { phase: "connected" },
      },
    ],
  }),
  usePrimaryEnvironmentId: () => environmentId,
}));

vi.mock("~/state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/entities")>()),
  useProjects: () => [
    {
      id: projectId,
      environmentId,
      title: "t3-mira-bot",
      workspaceRoot: "/Volumes/work/t3-mira-bot",
      archivedAt: null,
      pinnedAt: null,
    },
  ],
}));

vi.mock("~/hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/hooks/useSettings")>()),
  useEnvironmentSettings: () => DEFAULT_UNIFIED_SETTINGS,
}));

vi.mock("../messenger/useBotSpace", () => ({
  useBotSpace: () => ({
    snapshot: mockBotSnapshot,
    error: null,
    command: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock("~/state/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/state/server")>();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      scheduledTasksLive: () => tasksAtom,
      providersValueAtom: () => providersAtom,
    },
  };
});

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn().mockResolvedValue({ _tag: "Success", value: {} }),
}));

describe("ScheduledTasksCenterDialog", () => {
  it("renders desktop modal list, editor, and mobile drawer", async () => {
    using _darkMode = {
      [Symbol.dispose]: () => document.documentElement.classList.remove("dark"),
    };
    document.documentElement.classList.add("dark");
    using _openState = {
      [Symbol.dispose]: () => setScheduledTasksCenterOpen(false),
    };
    using _clock = fakeTimers({ now: new Date("2026-09-02T09:00:00.000Z").getTime() });
    const registry = AtomRegistry.make();
    setScheduledTasksCenterOpen(true);

    await page.viewport(1024, 780);
    await using _screen = await render(
      <RegistryContext.Provider value={registry}>
        <ScheduledTasksCenterDialog />
      </RegistryContext.Provider>,
    );

    await expect.element(page.getByText("工作日研发早报")).toBeVisible();
    await expect.element(page.getByText("CI 失败自动排查")).toBeVisible();
    await expect.element(page.getByText(/45m ago/)).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "New task" }));
    await expect.element(page.getByText("Send result to")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Back" }));
    await page.viewport(390, 844);
    await expect.element(page.getByText("工作日研发早报")).toBeVisible();

    setScheduledTasksCenterOpen(false);
    await using _drawer = await render(
      <RegistryContext.Provider value={registry}>
        <MobileLeftDrawer open onOpenChange={() => {}} />
      </RegistryContext.Provider>,
    );
    await expect.element(page.getByText("Scheduled tasks")).toBeVisible();
  });
});
