import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { render } from "../../../test/render";
import { BotSelectionToolbar } from "./BotSelectionToolbar";

function Fixture(props: { readonly onQuote: (text: string) => boolean }) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div className="mx-root">
      <div ref={setViewport} style={{ height: 120, overflow: "auto" }}>
        <p>划线引用这段话</p>
      </div>
      <p>视口外的落款</p>
      <BotSelectionToolbar viewport={viewport} onQuote={props.onQuote} />
    </div>
  );
}

it("quotes a selection made inside the viewport", async () => {
  const onQuote = vi.fn(() => true);
  await using screen = await render(<Fixture onQuote={onQuote} />, { router: false });

  await userEvent.tripleClick(screen.getByText("划线引用这段话").element());

  const quoteButton = page.getByRole("button", { name: "引用划线内容" });
  await expect.element(quoteButton).toBeVisible();
  await userEvent.click(quoteButton);

  expect(onQuote).toHaveBeenCalledExactlyOnceWith("划线引用这段话");
  await expect.element(quoteButton).not.toBeInTheDocument();
});

it("stays hidden for a selection outside the viewport", async () => {
  const onQuote = vi.fn(() => true);
  await using screen = await render(<Fixture onQuote={onQuote} />, { router: false });

  await userEvent.tripleClick(screen.getByText("视口外的落款").element());

  expect(document.querySelector("[aria-label='引用划线内容']")).toBeNull();
  expect(onQuote).not.toHaveBeenCalled();
});
