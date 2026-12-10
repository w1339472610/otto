const LEADING_FRONTMATTER =
  /^\uFEFF?---[ \t]*(?:\r\n|\r|\n)(?:[\s\S]*?(?:\r\n|\r|\n))??(?:---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/;

/**
 * Blanks a leading YAML frontmatter block so rendered previews skip it instead
 * of showing a rule and a setext heading. Masked characters become spaces and
 * line breaks stay, so source offsets (task checkbox edits) stay valid.
 */
export function maskMarkdownFrontmatter(markdown: string): string {
  return markdown.replace(LEADING_FRONTMATTER, (block) => block.replace(/[^\r\n]/g, " "));
}

/**
 * Splits a leading YAML frontmatter block (including its trailing line break)
 * from the Markdown body so rich-text editors can round-trip frontmatter intact.
 */
export function splitMarkdownFrontmatter(markdown: string): {
  readonly frontmatter: string;
  readonly body: string;
} {
  const match = LEADING_FRONTMATTER.exec(markdown);
  if (!match) return { frontmatter: "", body: markdown };
  let end = match[0].length;
  if (markdown.startsWith("\r\n", end)) end += 2;
  else if (markdown[end] === "\r" || markdown[end] === "\n") end += 1;
  return {
    frontmatter: markdown.slice(0, end),
    body: markdown.slice(end),
  };
}
