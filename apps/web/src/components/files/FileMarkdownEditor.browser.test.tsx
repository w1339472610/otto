import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { useComposerDraftStore } from "~/composerDraftStore";
import { render } from "../../../test/render";
import { FileMarkdownEditor } from "./FileMarkdownEditor";

const THREAD_REF = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};

describe("FileMarkdownEditor", () => {
  it("renders markdown live, supports instant heading input, and preserves frontmatter on edit", async () => {
    const onChange = vi.fn<(next: string) => void>();
    const initial = "---\ntitle: Notes\n---\n# Title\n\nFirst paragraph";

    await using screen = await render(
      <FileMarkdownEditor
        relativePath="notes.md"
        composerDraftTarget={THREAD_REF}
        contents={initial}
        onChange={onChange}
      />,
    );

    const heading = screen.container.querySelector("h1");
    expect(heading?.textContent).toBe("Title");

    const editorEl = screen.container.querySelector(".ProseMirror") as HTMLElement;
    await userEvent.click(editorEl);
    await userEvent.keyboard("{End}{Enter}## Subtitle");

    await expect.poll(() => screen.container.querySelector("h2")?.textContent).toBe("Subtitle");
    const lastCall = onChange.mock.calls.at(-1)?.[0];
    expect(lastCall).toBeDefined();
    expect(lastCall?.startsWith("---\ntitle: Notes\n---\n")).toBe(true);
    expect(lastCall).toContain("## Subtitle");
  });

  it("lets the user select rendered text and send it to AI as a review comment", async () => {
    useComposerDraftStore.setState({ draftsByThreadKey: {} });
    const initial = "---\ntitle: Notes\n---\n# Title\n\nTarget paragraph to rewrite";

    await using screen = await render(
      <FileMarkdownEditor
        relativePath="notes.md"
        composerDraftTarget={THREAD_REF}
        contents={initial}
        onChange={() => {}}
      />,
    );

    const paragraph = Array.from(screen.container.querySelectorAll("p")).find((p) =>
      p.textContent?.includes("Target paragraph to rewrite"),
    );
    expect(paragraph).toBeDefined();

    const textNode = paragraph!.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, textNode.textContent!.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));

    const askButton = page.getByRole("button", { name: "Ask AI" });
    await expect.element(askButton).toBeVisible();
    await userEvent.click(askButton);

    const promptInput = page.getByPlaceholder("Ask AI to edit selection…");
    await expect.element(promptInput).toBeVisible();
    await userEvent.fill(promptInput, "Make this more concise");
    await userEvent.keyboard("{Enter}");

    const draft = useComposerDraftStore.getState().getComposerDraft(THREAD_REF);
    expect(draft?.reviewComments).toHaveLength(1);
    expect(draft?.reviewComments[0]).toMatchObject({
      filePath: "notes.md",
      rangeLabel: "L6",
      text: "Make this more concise",
      diff: "Target paragraph to rewrite",
    });
  });

  it("renders markdown containing file links and @mentions without going blank", async () => {
    const onChange = vi.fn<(next: string) => void>();
    const markdown = [
      "# T3 Code",
      "",
      "See [00_glossary.md](docs/internals/00_glossary.md) and @AGENTS.md or @t3tools/contracts.",
      "",
      "Run `$review` with `vp run check:changed`.",
    ].join("\n");

    await using screen = await render(
      <FileMarkdownEditor
        relativePath="AGENTS.md"
        composerDraftTarget={THREAD_REF}
        contents={markdown}
        onChange={onChange}
      />,
    );

    const heading = screen.container.querySelector("h1");
    expect(heading?.textContent).toBe("T3 Code");
    expect(screen.container.textContent).toContain(
      "[00_glossary.md](docs/internals/00_glossary.md)",
    );
    expect(screen.container.textContent).toContain("@AGENTS.md");
    expect(onChange).not.toHaveBeenCalled();
  });
});
