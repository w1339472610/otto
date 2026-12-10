export type ConnectedAppCategory = "all" | "email" | "productivity" | "dev" | "mcp";

export type ConnectedAppAuthKind = "oauth" | "api-key" | "oauth-or-key";

export interface ConnectedAppKeySpec {
  readonly header: string;
  readonly prefix?: string;
  readonly placeholder: string;
  readonly hint: string;
}

export interface ConnectedAppItem {
  /** Valid T3 McpServerName: lowercase letters, digits, `-` and `_`, starting with a letter. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly note?: string;
  readonly category: Exclude<ConnectedAppCategory, "all">;
  readonly recommended?: boolean;
  readonly authKind: ConnectedAppAuthKind;
  readonly url: string;
  readonly keySpec?: ConnectedAppKeySpec;
  readonly badgeBg: string;
  readonly badgeFg: string;
  readonly glyph: string;
  readonly keywords: string;
}

export interface CustomMcpServerItem {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly enabled: boolean;
}

export const CONNECTED_APP_CATEGORIES: ReadonlyArray<{
  readonly id: ConnectedAppCategory;
  readonly label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "email", label: "邮箱" },
  { id: "productivity", label: "效率协作" },
  { id: "dev", label: "开发者工具" },
  { id: "mcp", label: "MCP 服务器" },
];

export const CONNECTED_APPS_CATALOG: ReadonlyArray<ConnectedAppItem> = [
  {
    id: "notion",
    name: "Notion",
    description: "检索、阅读与编辑页面和数据库（官方远程 MCP）",
    category: "productivity",
    recommended: true,
    authKind: "oauth",
    url: "https://mcp.notion.com/mcp",
    badgeBg: "#191919",
    badgeFg: "#ffffff",
    glyph: "N",
    keywords: "notion docs wiki database 文档 笔记 知识库",
  },
  {
    id: "composio",
    name: "Composio Connect",
    description: "通过一个 MCP 接入 Gmail、Google 日历、Drive、Slack 等 1000+ 应用",
    note: "支持浏览器一键登录，或在 Composio 设置中复制 ck_ 开头的 Connect Key。",
    category: "email",
    recommended: true,
    authKind: "oauth-or-key",
    url: "https://connect.composio.dev/mcp",
    keySpec: {
      header: "x-consumer-api-key",
      placeholder: "ck_…",
      hint: "在 Composio 账号的 Settings → Sessions & API Key 获取 ck_ 开头的 Connect Key。",
    },
    badgeBg: "#0ea5e9",
    badgeFg: "#ffffff",
    glyph: "C",
    keywords: "composio gmail mail google calendar drive slack 邮箱 邮件 日历 聚合",
  },
  {
    id: "fastmail",
    name: "Fastmail",
    description: "搜索、阅读和发送邮件，以及查看日历与联系人（官方 MCP）",
    category: "email",
    recommended: true,
    authKind: "oauth",
    url: "https://api.fastmail.com/mcp",
    badgeBg: "#2563eb",
    badgeFg: "#ffffff",
    glyph: "FM",
    keywords: "fastmail mail email calendar contacts 邮箱 邮件 日历",
  },
  {
    id: "agentmail",
    name: "AgentMail",
    description: "为机器人提供专属收发邮箱与收件箱管理",
    category: "email",
    recommended: true,
    authKind: "oauth",
    url: "https://mcp.agentmail.to/mcp",
    badgeBg: "#ea4335",
    badgeFg: "#ffffff",
    glyph: "M",
    keywords: "agentmail mail email inbox 邮箱 邮件 机器人邮箱",
  },
  {
    id: "github",
    name: "GitHub",
    description: "读取议题、拉取请求和仓库代码（官方 MCP）",
    category: "dev",
    recommended: true,
    authKind: "oauth",
    url: "https://api.githubcopilot.com/mcp/",
    badgeBg: "#24292f",
    badgeFg: "#ffffff",
    glyph: "GH",
    keywords: "github repo pr issue git 代码 仓库",
  },
  {
    id: "linear",
    name: "Linear",
    description: "查询与更新任务、周期和项目进度（官方 MCP）",
    category: "dev",
    recommended: true,
    authKind: "oauth",
    url: "https://mcp.linear.app/mcp",
    badgeBg: "#5e6ad2",
    badgeFg: "#ffffff",
    glyph: "L",
    keywords: "linear issue ticket sprint 任务 项目",
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "管理数据库、Edge Functions 与项目配置",
    category: "dev",
    authKind: "oauth",
    url: "https://mcp.supabase.com/mcp",
    badgeBg: "#3ecf8e",
    badgeFg: "#0b2418",
    glyph: "⚡",
    keywords: "supabase postgres db database 数据库",
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    description: "抓取网页内容并提取结构化 Markdown",
    category: "dev",
    authKind: "api-key",
    url: "https://mcp.firecrawl.dev/mcp",
    keySpec: {
      header: "Authorization",
      prefix: "Bearer ",
      placeholder: "fc-…",
      hint: "在 firecrawl.dev 控制台复制 API Key，将作为 Bearer Token 安全存储。",
    },
    badgeBg: "#ff5a1f",
    badgeFg: "#ffffff",
    glyph: "🔥",
    keywords: "firecrawl scrape crawl web 爬虫 网页",
  },
];

export const CATALOG_APP_IDS: ReadonlySet<string> = new Set(
  CONNECTED_APPS_CATALOG.map((item) => item.id),
);

/** Converts a user-typed server label into a valid T3 McpServerName (`^[a-z][a-z0-9_-]*$`). */
export function normalizeMcpServerName(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  if (!slug) return `mcp-${Date.now().toString(36)}`;
  const prefixed = /^[a-z]/.test(slug) ? slug : `mcp-${slug}`;
  if (prefixed === "t3-code" || prefixed === "t3-code-direct") {
    return `${prefixed}-custom`;
  }
  return prefixed;
}
