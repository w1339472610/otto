import { describe, expect, it } from "vite-plus/test";

import { maskMarkdownFrontmatter, splitMarkdownFrontmatter } from "./markdownFrontmatter.ts";

describe("maskMarkdownFrontmatter", () => {
  it("blanks leading frontmatter without moving later offsets", () => {
    const markdown = "---\r\nname: skill\r\n---\r\n# Skill\n- [ ] item\n";
    const masked = maskMarkdownFrontmatter(markdown);

    expect(masked).toBe("   \r\n           \r\n   \r\n# Skill\n- [ ] item\n");
    expect(masked.indexOf("[ ]")).toBe(markdown.indexOf("[ ]"));
  });

  it("handles a byte order mark, CR line endings, and a ... closing fence", () => {
    expect(maskMarkdownFrontmatter("\uFEFF---\na: 1\n---\n# Body")).toBe("    \n    \n   \n# Body");
    expect(maskMarkdownFrontmatter("---\ra: 1\r...\r# Body")).toBe("   \r    \r   \r# Body");
    expect(maskMarkdownFrontmatter("---\n---\n# Body")).toBe("   \n   \n# Body");
  });

  it("keeps a later horizontal rule when the frontmatter is empty", () => {
    expect(maskMarkdownFrontmatter("---\n---\n# Title\n\n---\nBody")).toBe(
      "   \n   \n# Title\n\n---\nBody",
    );
  });

  it("leaves unterminated or non-leading fences alone", () => {
    expect(maskMarkdownFrontmatter("---\na: 1\n")).toBe("---\na: 1\n");
    expect(maskMarkdownFrontmatter("# A\n---\nb\n---\n")).toBe("# A\n---\nb\n---\n");
    expect(maskMarkdownFrontmatter("---\na: 1\n----\n")).toBe("---\na: 1\n----\n");
  });
});

describe("splitMarkdownFrontmatter", () => {
  it("splits leading frontmatter including its trailing line break", () => {
    expect(splitMarkdownFrontmatter("---\ntitle: Doc\n---\n# Heading\nBody")).toEqual({
      frontmatter: "---\ntitle: Doc\n---\n",
      body: "# Heading\nBody",
    });
    expect(splitMarkdownFrontmatter("---\r\na: 1\r\n---\r\nBody")).toEqual({
      frontmatter: "---\r\na: 1\r\n---\r\n",
      body: "Body",
    });
  });

  it("returns empty frontmatter when none is present", () => {
    expect(splitMarkdownFrontmatter("# Heading\nBody")).toEqual({
      frontmatter: "",
      body: "# Heading\nBody",
    });
  });
});
