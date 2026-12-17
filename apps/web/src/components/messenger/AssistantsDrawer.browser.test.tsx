import type {
  BotCommand,
  BotModelSelection,
  BotSnapshot,
  ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AssistantsDrawer } from "./AssistantsDrawer";
import { ME, type MxAssistant, type MxSpace } from "./messengerModel";
import type { BotSpaceConnection } from "./useBotSpace";
import "./messenger.css";

const LEAD_ASSISTANT: MxAssistant = {
  id: "lead",
  name: "Mira Bot",
  tagline: "总助理",
  canDispatch: true,
  ink: "#3b82f6",
  shape: "orb",
};

const SPACE: MxSpace = {
  assistants: [LEAD_ASSISTANT],
  rooms: [
    {
      id: "dm-lead",
      kind: "dm",
      title: "Mira Bot",
      assistantId: "lead",
      members: [ME, "lead"],
      lastAt: 1,
      unread: 0,
    },
  ],
  messages: [],
  now: 1,
};

const CODEX_PROVIDER = {
  instanceId: "codex",
  driver: "codex",
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-13T00:00:00.000Z",
  models: [
    {
      slug: "glm-flash",
      name: "GLM-5.3-Flash",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning",
            type: "select",
            options: [
              { id: "low", label: "低" },
              { id: "high", label: "高", isDefault: true },
            ],
          },
        ],
      },
    },
  ],
} as unknown as ServerProvider;

function makeSnapshot(modelSelection: BotModelSelection | null = null): BotSnapshot {
  return {
    seq: 1,
    assistants: [
      {
        id: "lead",
        name: "Mira Bot",
        tagline: "总助理",
        job: "统筹协调",
        canDispatch: true,
        workspaceRoot: "",
        modelSelection,
        runtimeMode: "full-access",
      },
    ],
    channels: [
      {
        id: "general",
        name: "大厅",
        kind: "channel",
        createdAt: "2026-12-09T00:00:00.000Z",
      },
    ],
    messages: [],
    tasks: [],
    inbox: [],
    bindings: [],
    notes: {
      lead: "# Mira Bot 笔记\n\n## Lessons\n\n- 优先走 `vp test run` 验证\n",
    },
    memoryHistory: {
      lead: [
        {
          id: "hist-1",
          assistantId: "lead",
          kind: "tidy",
          summary: "自动整理（经验 1 · 背景 0 · 记录 0 · 归档 2 条）",
          at: "2026-12-10T01:00:00.000Z",
          previousRaw: "# Mira Bot 笔记\n\n## Lessons\n\n- 12-08 旧经验\n",
          nextRaw: "# Mira Bot 笔记\n\n## Lessons\n\n- 优先走 `vp test run` 验证\n",
        },
      ],
    },
    proactive: {
      enabled: true,
      briefingEnabled: true,
      briefingTime: "09:00",
      briefingDays: "weekdays",
      onInterrupted: "auto_resume",
      onStall: "notify",
      stallMinutes: 60,
      systemAlerts: true,
      quietEnabled: true,
      quietStart: "22:00",
      quietEnd: "09:00",
      syncFeishu: true,
      backgroundModel: null,
      dailyRunLimit: 20,
    },
  };
}

it("toggles assistant memory, triggers manual tidy, and toggles proactive auto-tidy", async () => {
  await page.viewport(1400, 900);
  const commands: Array<BotCommand> = [];
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot(),
    error: null,
    command: async (input) => {
      commands.push(input);
      return null;
    },
  };

  await using screen = await render(
    <AssistantsDrawer
      space={SPACE}
      botSpace={botSpace}
      providers={[]}
      activeAssistantId="lead"
      onLeaveCreate={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: /它记住了什么/ }));

  const memorySwitch = screen.getByRole("switch", { name: "开启 Trima 跨会话记忆" });
  await expect.element(memorySwitch).toHaveAttribute("aria-checked", "true");

  // Quick-add a lesson card
  const quickInput = screen.getByPlaceholder("快速添加一条偏好、规矩或避坑经验…");
  await userEvent.fill(quickInput, "修改后跑 typecheck");
  await userEvent.click(screen.getByRole("button", { name: "添加" }));
  expect(commands.at(-1)).toMatchObject({
    type: "saveNotes",
    assistantId: "lead",
  });
  expect((commands.at(-1) as Extract<BotCommand, { type: "saveNotes" }>).raw).toContain(
    "修改后跑 typecheck",
  );
  expect((commands.at(-1) as Extract<BotCommand, { type: "saveNotes" }>).raw).not.toContain(
    "## Lessons",
  );

  // Switch to History tab and trigger Undo
  await userEvent.click(screen.getByRole("button", { name: /变更历史/ }));
  const undoButton = screen.getByRole("button", { name: "撤销" });
  await userEvent.click(undoButton);
  expect(commands.at(-1)).toEqual({
    type: "undoMemoryChange",
    assistantId: "lead",
    historyId: "hist-1",
  });

  const tidyButton = screen.getByRole("button", { name: "立即整理" });
  await expect.element(tidyButton).toBeEnabled();
  await userEvent.click(tidyButton);
  expect(commands.at(-1)).toEqual({ type: "tidyMemory", assistantId: "lead" });

  await userEvent.click(memorySwitch);
  expect(commands.at(-1)).toEqual({
    type: "saveAssistant",
    assistant: expect.objectContaining({
      id: "lead",
      memoryEnabled: false,
    }),
  });
  await expect.element(memorySwitch).toHaveAttribute("aria-checked", "false");
  await expect.element(tidyButton).toBeDisabled();

  await userEvent.click(screen.getByRole("button", { name: "详情" }));
  await expect.element(screen.getByText("已关闭")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: /主动提醒与任务接管/ }));
  const autoTidySwitch = screen.getByRole("switch", { name: "自动整理助手记忆" });
  await expect.element(autoTidySwitch).toHaveAttribute("aria-checked", "true");

  await userEvent.click(autoTidySwitch);
  expect(commands.at(-1)).toEqual({
    type: "saveProactive",
    config: expect.objectContaining({
      autoTidyMemory: false,
    }),
  });
});

it("saves an assistant's reasoning effort", async () => {
  await page.viewport(1400, 900);
  const commands: Array<BotCommand> = [];
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot({ instanceId: "codex", model: "glm-flash" }),
    error: null,
    command: async (input) => {
      commands.push(input);
      return null;
    },
  };

  await using screen = await render(
    <AssistantsDrawer
      space={SPACE}
      botSpace={botSpace}
      providers={[CODEX_PROVIDER]}
      activeAssistantId="lead"
      onLeaveCreate={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const effort = screen.getByLabelText("思考程度");
  await expect.element(effort).toHaveValue("__default__");
  await userEvent.selectOptions(effort, "high");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(commands.at(-1)).toMatchObject({
    type: "saveAssistant",
    assistant: {
      modelSelection: {
        instanceId: "codex",
        model: "glm-flash",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
    },
  });
});

it("renders as a full-screen mobile drawer with back navigation and assistant creation", async () => {
  await page.viewport(390, 844);
  const onClose = vi.fn();
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot({ instanceId: "codex", model: "glm-flash" }),
    error: null,
    command: async () => null,
  };

  await using screen = await render(
    <AssistantsDrawer
      space={SPACE}
      botSpace={botSpace}
      providers={[CODEX_PROVIDER]}
      activeAssistantId="lead"
      onLeaveCreate={vi.fn()}
      onClose={onClose}
    />,
  );

  await expect.element(screen.getByRole("complementary", { name: "助手设置" })).toBeVisible();
  await expect.element(screen.getByText("模型与权限")).toBeVisible();
  await expect.element(screen.getByText("能力与配置")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "全部助手" }));
  await expect.element(screen.getByRole("button", { name: "新建" })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "返回" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("places memory item actions below text and keeps memory subpage overflow-free on desktop and mobile", async () => {
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot(),
    error: null,
    command: async () => null,
  };

  for (const [width, height] of [
    [1400, 900],
    [390, 844],
  ] as const) {
    await page.viewport(width, height);
    await using screen = await render(
      <div className="mx-conv" style={{ width: "100vw", height: "100vh" }}>
        <AssistantsDrawer
          space={SPACE}
          botSpace={botSpace}
          providers={[]}
          activeAssistantId="lead"
          onLeaveCreate={vi.fn()}
          onClose={vi.fn()}
        />
      </div>,
    );

    await userEvent.click(screen.getByRole("button", { name: /它记住了什么/ }));

    const cardsTab = screen.getByRole("button", { name: /记忆条目/ });
    const rawTab = screen.getByRole("button", { name: "Markdown 原文" });
    const historyTab = screen.getByRole("button", { name: /变更历史/ });
    await expect.element(cardsTab).toHaveAttribute("data-on", "true");
    await expect.element(rawTab).toHaveAttribute("data-on", "false");
    await expect.element(historyTab).toHaveAttribute("data-on", "false");

    const factText = screen.getByText("优先走 `vp test run` 验证").element();
    const editBtn = screen.getByRole("button", { name: "编辑第 1 条" }).element();
    expect(editBtn.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      factText.getBoundingClientRect().bottom - 1,
    );

    await userEvent.click(historyTab);
    await expect.element(historyTab).toHaveAttribute("data-on", "true");
    await expect.element(cardsTab).toHaveAttribute("data-on", "false");

    const historySummary = screen
      .getByText("自动整理（经验 1 · 背景 0 · 记录 0 · 归档 2 条）")
      .element();
    const undoBtn = screen.getByRole("button", { name: "撤销" }).element();
    expect(undoBtn.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      historySummary.getBoundingClientRect().right - 1,
    );

    const drawer = screen.getByRole("complementary", { name: "助手设置" }).element();
    expect(drawer.scrollWidth).toBeLessThanOrEqual(drawer.clientWidth + 1);
  }
});

it("notifies onCreatedAssistant with the new assistant id after saving a new assistant", async () => {
  await page.viewport(1400, 900);
  const commands: Array<BotCommand> = [];
  const onCreatedAssistant = vi.fn();
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot(null),
    error: null,
    command: async (input) => {
      commands.push(input);
      return null;
    },
  };

  await using screen = await render(
    <AssistantsDrawer
      space={SPACE}
      botSpace={botSpace}
      providers={[]}
      createAssistant
      onLeaveCreate={vi.fn()}
      onCreatedAssistant={onCreatedAssistant}
      onClose={vi.fn()}
    />,
  );

  await userEvent.fill(screen.getByPlaceholder("例如：调研员"), "开发助手");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  const saved = commands.at(-1);
  expect(saved).toMatchObject({
    type: "saveAssistant",
    assistant: { name: "开发助手" },
  });
  if (saved?.type === "saveAssistant") {
    expect(onCreatedAssistant).toHaveBeenCalledExactlyOnceWith(saved.assistant.id);
  }
});

it("renders the acrylic clip badge without status clutter, cycles runtime mode via IC chip, and switches curved tabs", async () => {
  await page.viewport(390, 844);
  const commands: Array<BotCommand> = [];
  const botSpace: BotSpaceConnection = {
    snapshot: makeSnapshot(),
    error: null,
    command: async (input) => {
      commands.push(input);
      return null;
    },
  };

  await using screen = await render(
    <AssistantsDrawer
      space={SPACE}
      botSpace={botSpace}
      providers={[]}
      activeAssistantId="lead"
      onLeaveCreate={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  await expect.element(screen.getByText("TRIMA // PASS")).toBeVisible();
  await expect.element(screen.getByText("待命中")).not.toBeInTheDocument();

  const chipButton = screen.getByRole("button", { name: /切换运行权限，当前：完全访问/ });
  await userEvent.click(chipButton);
  await expect
    .element(screen.getByRole("button", { name: /切换运行权限，当前：每步需确认/ }))
    .toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(commands.at(-1)).toMatchObject({
    type: "saveAssistant",
    assistant: {
      id: "lead",
      runtimeMode: "approval-required",
    },
  });

  const detailTab = screen.getByRole("tab", { name: "详情" });
  const routinesTab = screen.getByRole("tab", { name: "例行" });
  const sessionsTab = screen.getByRole("tab", { name: "会话" });
  await expect.element(detailTab).toHaveAttribute("aria-selected", "true");

  await userEvent.click(routinesTab);
  await expect.element(routinesTab).toHaveAttribute("aria-selected", "true");
  await expect.element(detailTab).toHaveAttribute("aria-selected", "false");

  await userEvent.click(sessionsTab);
  await expect.element(sessionsTab).toHaveAttribute("aria-selected", "true");
  await expect.element(screen.getByText("暂无已关联的频道会话")).toBeVisible();

  const drawer = screen.getByRole("complementary", { name: "助手设置" }).element();
  expect(drawer.scrollWidth).toBeLessThanOrEqual(drawer.clientWidth + 1);
});
