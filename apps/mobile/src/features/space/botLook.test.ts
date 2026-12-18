import { describe, expect, it } from "vite-plus/test";

import { channelTone, defaultChannelInk, resolveBotLook } from "./botLook";

describe("botLook", () => {
  it("gives an assistant one ink and silhouette, and lets the ink it chose itself win", () => {
    expect(resolveBotLook("dev")).toEqual({ ink: "#f08324", variant: "capsule" });
    expect(resolveBotLook("dev", "#123456")).toEqual({ ink: "#123456", variant: "capsule" });
    expect(resolveBotLook("someone-new", null, "orb").variant).toBe("orb");
    expect(resolveBotLook("someone-new", null, "pop-sq").variant).toBe("pop-sq");
    expect(resolveBotLook("someone-new", null, "keycap-dome").variant).toBe("keycap-dome");
    expect(resolveBotLook("someone-new", null, "snack-onigiri").variant).toBe("snack-onigiri");
    expect(resolveBotLook("someone-new", null, "sticker-cat").variant).toBe("sticker-cat");
    expect(resolveBotLook("someone-new", null, "pixel-cat").variant).toBe("pixel-cat");
    expect(resolveBotLook("someone-new", null, "peek-01").variant).toBe("peek-01");
    expect(resolveBotLook("someone-new", null, "loop-01").variant).toBe("loop-01");
    expect(resolveBotLook("someone-new", null, "bite-01").variant).toBe("bite-01");
    expect(resolveBotLook("someone-new")).toEqual(resolveBotLook("someone-new"));
    expect(resolveBotLook("someone-new").ink).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps a channel's tile colour stable when the channel names none", () => {
    expect(defaultChannelInk("design")).toBe(defaultChannelInk("design"));
    expect(channelTone("announce")).toEqual(channelTone("announce"));
    expect(channelTone("announce")[0]).toMatch(/^#[0-9a-f]{6}$/);
  });
});
