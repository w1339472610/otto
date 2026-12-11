import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ChannelSettingsDrawer } from "./ChannelSettingsDrawer";
import { ME, type MxAssistant, type MxRoom, type MxSpace } from "./messengerModel";

const lead: MxAssistant = {
  id: "lead",
  name: "Mira Bot",
  tagline: "总助理",
  canDispatch: true,
  ink: "#3b82f6",
  shape: "orb",
};

const dev: MxAssistant = {
  id: "dev",
  name: "产品研发",
  tagline: "写代码",
  canDispatch: false,
  ink: "#f59e0b",
  shape: "star",
};

const ops: MxAssistant = {
  id: "ops",
  name: "问题排查",
  tagline: "排障",
  canDispatch: false,
  ink: "#10b981",
  shape: "capsule",
};

const room: MxRoom = {
  id: "c-growth",
  kind: "channel",
  title: "增长项目",
  members: [ME, lead.id, dev.id],
  lastAt: 0,
  unread: 0,
};

const space: MxSpace = {
  assistants: [lead, dev, ops],
  rooms: [room],
  messages: [],
  now: 0,
};

it("adds and removes assistants in channel settings", async () => {
  const onUpdateMembers = vi.fn();

  await using screen = await render(
    <ChannelSettingsDrawer
      space={space}
      room={room}
      onUpdateMembers={onUpdateMembers}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByText("2 个助手在频道中")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "加入 问题排查" }));
  expect(onUpdateMembers).toHaveBeenCalledWith("c-growth", ["lead", "dev", "ops"]);

  await userEvent.click(screen.getByRole("button", { name: "移除 产品研发" }));
  expect(onUpdateMembers).toHaveBeenCalledWith("c-growth", ["lead"]);
});

it("edits channel avatar modes and renames the channel", async () => {
  const onUpdateChannel = vi.fn();

  await using screen = await render(
    <ChannelSettingsDrawer
      space={space}
      room={room}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  // Switch to assistant cluster avatar and rename
  await userEvent.click(screen.getByRole("button", { name: "更换头像与名称" }));
  await userEvent.click(screen.getByRole("button", { name: "助手" }));
  const nameInput = screen.getByRole("textbox", { name: "频道名称" });
  await userEvent.clear(nameInput);
  await userEvent.type(nameInput, "增长核心组");
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    name: "增长核心组",
    avatar: { kind: "cluster" },
  });

  // Switch to custom text + color avatar
  await userEvent.click(screen.getByRole("button", { name: "更换头像与名称" }));
  await userEvent.click(screen.getByRole("button", { name: "文字" }));
  await userEvent.type(screen.getByRole("textbox", { name: "头像文字" }), "增长");
  await userEvent.click(screen.getByRole("button", { name: "头像颜色 #36c78c" }));
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    avatar: { kind: "text", text: "增长", ink: "#36c78c" },
  });

  // Switch to emoji avatar
  await userEvent.click(screen.getByRole("button", { name: "更换头像与名称" }));
  await userEvent.click(screen.getByRole("button", { name: "Emoji" }));
  await userEvent.click(screen.getByRole("button", { name: "选择表情 🚀" }));
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    avatar: { kind: "emoji", emoji: "🚀" },
  });
});

it("resets a custom channel avatar back to default", async () => {
  const onUpdateChannel = vi.fn();
  const customRoom: MxRoom = {
    ...room,
    avatar: { kind: "emoji", emoji: "🚀", ink: "#9a74f7" },
  };

  await using screen = await render(
    <ChannelSettingsDrawer
      space={{ ...space, rooms: [customRoom] }}
      room={customRoom}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByText("🚀")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "更换头像与名称" }));
  await userEvent.click(screen.getByRole("button", { name: "恢复默认头像" }));
  await userEvent.click(screen.getByRole("button", { name: "保存" }));

  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", { avatar: null });
});

it("defaults channel auto-reply to off and lets the user enable, switch, and disable it", async () => {
  const onUpdateChannel = vi.fn();

  await using offScreen = await render(
    <ChannelSettingsDrawer
      space={space}
      room={room}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  const toggle = offScreen.getByRole("switch", { name: "开启主动应答" });
  await expect.element(toggle).toHaveAttribute("aria-checked", "false");
  await expect
    .element(offScreen.getByRole("radiogroup", { name: "选择主动应答的助手" }))
    .not.toBeInTheDocument();

  await userEvent.click(toggle);
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", { autoReplyAssistantId: "lead" });

  onUpdateChannel.mockClear();
  const enabledRoom: MxRoom = { ...room, autoReplyAssistantId: "lead" };
  await using onScreen = await render(
    <ChannelSettingsDrawer
      space={{ ...space, rooms: [enabledRoom] }}
      room={enabledRoom}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  const enabledToggle = onScreen.getByRole("switch", { name: "开启主动应答" });
  await expect.element(enabledToggle).toHaveAttribute("aria-checked", "true");
  await expect
    .element(onScreen.getByRole("radio", { name: "Mira Bot" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(onScreen.getByRole("radio", { name: "产品研发" }));
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", { autoReplyAssistantId: "dev" });

  await userEvent.click(enabledToggle);
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", { autoReplyAssistantId: null });
});

it("disables the auto-reply switch when the channel has no assistants", async () => {
  const emptyRoom: MxRoom = { ...room, members: [ME] };

  await using screen = await render(
    <ChannelSettingsDrawer
      space={{ ...space, rooms: [emptyRoom] }}
      room={emptyRoom}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={vi.fn()}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect.element(screen.getByRole("switch", { name: "开启主动应答" })).toBeDisabled();
});

it("shows delete channel button for custom channels with confirmation, and hides it for lobby", async () => {
  const onDeleteChannel = vi.fn();

  await using customScreen = await render(
    <ChannelSettingsDrawer
      space={space}
      room={room}
      onUpdateMembers={vi.fn()}
      onDeleteChannel={onDeleteChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await userEvent.click(customScreen.getByRole("button", { name: "删除频道" }));
  await expect
    .element(customScreen.getByRole("dialog", { name: "删除频道「增长项目」" }))
    .toBeVisible();
  await userEvent.click(
    customScreen
      .getByRole("dialog", { name: "删除频道「增长项目」" })
      .getByRole("button", { name: "删除频道" }),
  );
  expect(onDeleteChannel).toHaveBeenCalledExactlyOnceWith("c-growth");

  const lobbyRoom: MxRoom = { ...room, id: "general", title: "大厅" };
  await using lobbyScreen = await render(
    <ChannelSettingsDrawer
      space={{ ...space, rooms: [lobbyRoom] }}
      room={lobbyRoom}
      onUpdateMembers={vi.fn()}
      onDeleteChannel={vi.fn()}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect
    .element(lobbyScreen.getByRole("button", { name: "删除频道" }))
    .not.toBeInTheDocument();
});

it("configures channel summary frequency preset and model override", async () => {
  const onUpdateChannel = vi.fn();
  const providers: ReadonlyArray<ServerProvider> = [
    {
      instanceId: ProviderInstanceId.make("claude-main"),
      driver: ProviderDriverKind.make("claudeAgent"),
      status: "ready",
      displayName: "Claude",
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        {
          slug: "claude-haiku-4-5",
          name: "Claude Haiku 4.5",
          isCustom: false,
          isDefault: true,
          capabilities: null,
        },
        {
          slug: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          isCustom: false,
          isDefault: false,
          capabilities: null,
        },
      ],
      slashCommands: [],
      skills: [],
    } as unknown as ServerProvider,
  ];

  await using screen = await render(
    <ChannelSettingsDrawer
      space={space}
      room={room}
      providers={providers}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  const freqSelect = screen.getByRole("combobox", { name: "自动总结频率" });
  await expect.element(freqSelect).toHaveValue("normal");
  await userEvent.selectOptions(freqSelect, "frequent");
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    summaryConfig: { frequency: "frequent" },
  });

  const providerSelect = screen.getByRole("combobox", { name: "频道总结模型提供商" });
  await userEvent.selectOptions(providerSelect, "claude-main");
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    summaryConfig: {
      modelSelection: { instanceId: "claude-main", model: "claude-haiku-4-5" },
    },
  });

  const configuredRoom: MxRoom = {
    ...room,
    summaryConfig: {
      frequency: "off",
      modelSelection: { instanceId: "claude-main", model: "claude-haiku-4-5" },
    },
  };
  await using configuredScreen = await render(
    <ChannelSettingsDrawer
      space={{ ...space, rooms: [configuredRoom] }}
      room={configuredRoom}
      providers={providers}
      onUpdateMembers={vi.fn()}
      onUpdateChannel={onUpdateChannel}
      onClose={vi.fn()}
    />,
    { router: false },
  );

  await expect
    .element(configuredScreen.getByRole("combobox", { name: "自动总结频率" }))
    .toHaveValue("off");
  const modelSelect = configuredScreen.getByRole("combobox", { name: "频道总结具体模型" });
  await userEvent.selectOptions(modelSelect, "claude-sonnet-4-6");
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    summaryConfig: {
      modelSelection: { instanceId: "claude-main", model: "claude-sonnet-4-6" },
    },
  });

  await userEvent.selectOptions(
    configuredScreen.getByRole("combobox", { name: "频道总结模型提供商" }),
    "__default__",
  );
  expect(onUpdateChannel).toHaveBeenCalledWith("c-growth", {
    summaryConfig: { modelSelection: null },
  });
});
