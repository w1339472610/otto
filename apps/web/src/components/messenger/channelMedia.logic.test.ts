import { describe, expect, it } from "vite-plus/test";

import { collectChannelMedia, fileExtensionBadge, groupChannelMediaByMonth } from "./channelMedia";
import { ME, type MxSpace } from "./messengerModel";

const baseSpace: MxSpace = {
  now: Date.parse("2026-12-06T12:00:00+08:00"),
  assistants: [
    {
      id: "researcher",
      name: "调研员",
      tagline: "整理资料",
      canDispatch: false,
      ink: "#6d60e8",
      shape: "orb",
    },
  ],
  rooms: [
    {
      id: "ch-fde",
      kind: "channel",
      title: "FDE 企业提效",
      members: [ME, "researcher"],
      lastAt: Date.parse("2026-12-06T08:48:00+08:00"),
      unread: 0,
    },
  ],
  docs: [
    {
      channelId: "ch-fde",
      name: "plan.md",
      relativePath: "plan.md",
      path: "/Users/wcl/.t3/userdata/bot/docs/ch-fde/plan.md",
      sizeBytes: 512,
      updatedAt: Date.parse("2026-12-07T09:00:00+08:00"),
    },
    {
      channelId: "ch-fde",
      name: "api.md",
      relativePath: "specs/api.md",
      path: "/Users/wcl/.t3/userdata/bot/docs/ch-fde/specs/api.md",
      sizeBytes: 1024,
      updatedAt: Date.parse("2026-12-06T08:48:00+08:00"),
    },
    {
      channelId: "other-room",
      name: "secret.md",
      relativePath: "secret.md",
      path: "/Users/wcl/.t3/userdata/bot/docs/other-room/secret.md",
      sizeBytes: 256,
      updatedAt: Date.parse("2026-12-07T10:00:00+08:00"),
    },
  ],
  messages: [
    {
      seq: 10,
      roomId: "ch-fde",
      by: "researcher",
      at: Date.parse("2026-11-28T10:00:00+08:00"),
      text: "参考 [官网文档](https://docs.example.com/fde) 以及 https://example.com/pricing。",
      kind: "answer",
      files: [
        {
          attachment: {
            type: "file",
            id: "att-pdf-1",
            name: "FDE一页纸_客户版_v1.pdf",
            mimeType: "application/pdf",
            sizeBytes: 144_719,
          },
        },
      ],
      pictures: [{ name: "cover.png", hue: 210 }],
    },
    {
      seq: 22,
      roomId: "ch-fde",
      thread: 10,
      by: "researcher",
      at: Date.parse("2026-12-06T08:48:00+08:00"),
      text: "已修改 [AppSidebarLayout.tsx](file:///Volumes/work/t3code-src/apps/web/src/components/AppSidebarLayout.tsx#L1-L20) 和 `/Users/wcl/.t3/bot/workspaces/dev/index.html`，以及 `/Users/wcl/.t3/userdata/bot/assistant-memory/researcher.md`。",
      kind: "answer",
      fileRefs: [
        {
          path: "index.html",
          workspace: "/Users/wcl/.t3/bot/workspaces/dev",
          name: "index.html",
        },
        {
          path: "/Volumes/work/t3code-src/apps/web/src/components/AppSidebarLayout.tsx",
          name: "AppSidebarLayout.tsx",
        },
        {
          path: "/Users/wcl/.t3/userdata/bot/docs/ch-fde/plan.md",
          name: "plan.md",
        },
      ],
    },
    {
      seq: 30,
      roomId: "other-room",
      by: ME,
      at: Date.parse("2026-12-06T09:00:00+08:00"),
      text: "别的频道的文件 `/Users/wcl/other.md`",
      kind: "text",
    },
  ],
};

describe("collectChannelMedia", () => {
  it("lists only curated channel docs and uploaded attachments, excluding arbitrary turn fileRefs and path mentions", () => {
    const media = collectChannelMedia(baseSpace, "ch-fde");

    expect(media.files).toHaveLength(3);
    expect(media.files[0]).toMatchObject({
      kind: "local",
      name: "plan.md",
      extension: "MD",
      path: "/Users/wcl/.t3/userdata/bot/docs/ch-fde/plan.md",
      displayPath: "plan.md",
      sizeBytes: 512,
      source: "doc",
    });
    expect(media.files[1]).toMatchObject({
      kind: "local",
      name: "api.md",
      extension: "MD",
      path: "/Users/wcl/.t3/userdata/bot/docs/ch-fde/specs/api.md",
      displayPath: "specs/api.md",
      sizeBytes: 1024,
      source: "doc",
    });
    expect(media.files[2]).toMatchObject({
      kind: "attachment",
      seq: 10,
      name: "FDE一页纸_客户版_v1.pdf",
      extension: "PDF",
      sizeBytes: 144_719,
    });
    expect(media.files.some((file) => file.name === "index.html")).toBe(false);
    expect(media.files.some((file) => file.name === "AppSidebarLayout.tsx")).toBe(false);
    expect(media.files.some((file) => file.name === "researcher.md")).toBe(false);
    expect(media.files.some((file) => file.name === "secret.md")).toBe(false);
  });

  it("collects images and external links without leaking other rooms", () => {
    const media = collectChannelMedia(baseSpace, "ch-fde");

    expect(media.images).toHaveLength(1);
    expect(media.images[0]?.name).toBe("cover.png");

    expect(media.links).toHaveLength(2);
    expect(media.links[0]).toMatchObject({
      url: "https://docs.example.com/fde",
      label: "官网文档",
      host: "docs.example.com",
    });
    expect(media.links[1]).toMatchObject({
      url: "https://example.com/pricing",
      host: "example.com",
    });
  });

  it("groups items by month in newest-first order and formats extensions", () => {
    const media = collectChannelMedia(baseSpace, "ch-fde");
    const groups = groupChannelMediaByMonth(media.files, "zh-CN");

    expect(groups).toHaveLength(2);
    expect(groups[0]?.key).toBe("2026-12");
    expect(groups[0]?.items).toHaveLength(2);
    expect(groups[1]?.key).toBe("2026-11");
    expect(groups[1]?.items).toHaveLength(1);

    expect(fileExtensionBadge("report.docx")).toBe("DOCX");
    expect(fileExtensionBadge("README")).toBeNull();
  });
});
