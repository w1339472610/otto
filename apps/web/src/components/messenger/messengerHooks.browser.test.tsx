import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useAutoScroll } from "./messengerHooks";

function AutoScrollFixture({ rows }: { readonly rows: number }) {
  const { attach, isAway } = useAutoScroll();
  return (
    <div style={{ height: 160, overflow: "auto" }} ref={attach}>
      <div style={{ height: rows * 40 }}>
        <div>first</div>
        <div>last</div>
      </div>
      {isAway ? <button type="button">回到最新</button> : null}
    </div>
  );
}

it("keeps following when layout shifts scrollTop without an upward gesture", async () => {
  await using screen = await render(<AutoScrollFixture rows={20} />, { router: false });
  const scroll = screen.container.querySelector<HTMLElement>("div[style]")!;
  await vi.waitFor(() => {
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
    expect(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight).toBeLessThanOrEqual(1);
  });

  await screen.rerender(<AutoScrollFixture rows={24} />);
  scroll.scrollTop = 0;
  scroll.dispatchEvent(new Event("scroll"));

  await vi.waitFor(() => {
    expect(scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight).toBeLessThanOrEqual(1);
  });
  expect(screen.container.querySelector("button")).toBeNull();
});
