import { describe, expect, it } from "vite-plus/test";

import {
  collectChannelMedia,
  fileExtensionBadge,
  groupChannelMediaByMonth,
  shortenDisplayPath,
} from "./channelMedia";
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
      text: "已生成 [询盘小样_素材与指令.md](file:///Users/wcl/.mirasim/assistants/fde-kit/out/询盘小样_素材与指令.md#L1-L20) 和 `/Users/wcl/.mirasim/assistants/fde-kit/out/询盘小样_前后对照.png`。",
      kind: "answer",
      fileRefs: [
        {
          path: "fde-kit/out/询盘小样_素材与指令.md",
          workspace: "/Users/wcl/.mirasim/assistants",
          name: "询盘小样_素材与指令.md",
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
  it("aggregates files from main channel and sub-threads, deduplicating turn refs vs markdown links", () => {
    const media = collectChannelMedia(baseSpace, "ch-fde");

    expect(media.files).toHaveLength(3);
    // Newest first (seq 22 before seq 10)
    expect(media.files[0]).toMatchObject({
      kind: "local",
      seq: 22,
      thread: 10,
      name: "询盘小样_素材与指令.md",
      extension: "MD",
      path: "/Users/wcl/.mirasim/assistants/fde-kit/out/询盘小样_素材与指令.md",
      displayPath: "~/.mirasim/assistants/fde-kit/out/询盘小样_素材与指令.md",
      source: "turn",
    });
    expect(media.files[1]).toMatchObject({
      kind: "local",
      seq: 22,
      thread: 10,
      name: "询盘小样_前后对照.png",
      extension: "PNG",
      source: "markdown",
    });
    expect(media.files[2]).toMatchObject({
      kind: "attachment",
      seq: 10,
      name: "FDE一页纸_客户版_v1.pdf",
      extension: "PDF",
      sizeBytes: 144_719,
    });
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

  it("groups items by month and formats paths/extensions", () => {
    const media = collectChannelMedia(baseSpace, "ch-fde");
    const groups = groupChannelMediaByMonth(media.files, "zh-CN");

    expect(groups).toHaveLength(2);
    expect(groups[0]?.key).toBe("2026-12");
    expect(groups[0]?.items).toHaveLength(2);
    expect(groups[1]?.key).toBe("2026-11");
    expect(groups[1]?.items).toHaveLength(1);

    expect(shortenDisplayPath("/Users/alice/work/doc.md")).toBe("~/work/doc.md");
    expect(fileExtensionBadge("report.docx")).toBe("DOCX");
    expect(fileExtensionBadge("README")).toBeNull();
  });
});
