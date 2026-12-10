import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ServerIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { ensureLocalApi } from "~/localApi";
import {
  CONNECTED_APP_CATEGORIES,
  CONNECTED_APPS_CATALOG,
  type ConnectedAppCategory,
  type ConnectedAppItem,
} from "./connectedAppsCatalog";
import { AssistantFace } from "./Faces";
import type { MxAssistant } from "./messengerModel";
import { showUndoToast } from "./messengerUiStore";
import type { ConnectedAppsController } from "./useConnectedApps";

export interface BotAppAccessMap {
  /** undefined or "all" means all bots can use it; string[] restricts to specific assistant ids. */
  readonly [appId: string]: "all" | ReadonlyArray<string>;
}

interface ConnectedAppsDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly assistants: ReadonlyArray<MxAssistant>;
  readonly controller: ConnectedAppsController;
  readonly botAccess: BotAppAccessMap;
  readonly onChangeBotAccess: (appId: string, access: "all" | ReadonlyArray<string>) => void;
}

function AppBadge(props: { readonly app: ConnectedAppItem }) {
  const { app } = props;
  return (
    <span
      className="mx-apps-badge"
      style={{ background: app.badgeBg, color: app.badgeFg }}
      aria-hidden="true"
    >
      {app.glyph}
    </span>
  );
}

export function ConnectedAppsDialog(props: ConnectedAppsDialogProps) {
  const { open, onClose, controller } = props;
  const [view, setView] = useState<"browse" | "connected">("browse");
  const [category, setCategory] = useState<ConnectedAppCategory>("all");
  const [query, setQuery] = useState("");
  const [pendingKeyApp, setPendingKeyApp] = useState<ConnectedAppItem | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [callbackUrlDraft, setCallbackUrlDraft] = useState("");
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [expandedAccessId, setExpandedAccessId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Escape key to close the modal while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const connectedCount = controller.connectedCatalogIds.length + controller.customServers.length;
  const trimmedQuery = query.trim().toLowerCase();

  const matchesSearch = (app: ConnectedAppItem) => {
    if (!trimmedQuery) return true;
    return (
      app.name.toLowerCase().includes(trimmedQuery) ||
      app.description.toLowerCase().includes(trimmedQuery) ||
      app.keywords.toLowerCase().includes(trimmedQuery)
    );
  };

  const filteredApps = CONNECTED_APPS_CATALOG.filter((app) => {
    if (!matchesSearch(app)) return false;
    if (category === "all" || category === "mcp") return true;
    return app.category === category;
  });

  const recommendedApps =
    category === "all" && !trimmedQuery ? filteredApps.filter((app) => app.recommended) : [];
  const otherApps =
    category === "all" && !trimmedQuery
      ? filteredApps.filter((app) => !app.recommended)
      : filteredApps;

  const connectedCatalogApps = CONNECTED_APPS_CATALOG.filter(
    (app) => controller.statusOf(app) !== "disconnected",
  );

  const openExternal = (url: string) => {
    const api = ensureLocalApi();
    if (api?.shell?.openExternal) {
      void api.shell.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleActionClick = async (app: ConnectedAppItem) => {
    const state = controller.statusOf(app);
    if (state === "connected") {
      setView("connected");
      setExpandedAccessId(app.id);
      return;
    }
    if (app.authKind === "api-key") {
      setPendingKeyApp(app);
      setApiKeyDraft("");
      return;
    }
    setPendingKeyApp(null);
    setCallbackUrlDraft("");
    const err = await controller.startOAuth(app);
    if (err !== null) {
      showUndoToast(`连接失败：${err}`);
    } else if (!controller.isLive) {
      showUndoToast(`已连接「${app.name}」（模拟预览）`);
    }
  };

  const handleConfirmApiKey = async () => {
    if (pendingKeyApp === null || !apiKeyDraft.trim()) return;
    const err = await controller.connectWithKey(pendingKeyApp, apiKeyDraft);
    if (err !== null) {
      showUndoToast(`保存失败：${err}`);
      return;
    }
    showUndoToast(`已连接「${pendingKeyApp.name}」`);
    setPendingKeyApp(null);
    setApiKeyDraft("");
  };

  const handleCompleteOAuth = async () => {
    if (!callbackUrlDraft.trim()) return;
    const label = controller.oauthFlow?.label ?? "应用";
    const err = await controller.completeOAuth(callbackUrlDraft);
    if (err !== null) {
      showUndoToast(`授权失败：${err}`);
      return;
    }
    setCallbackUrlDraft("");
    showUndoToast(`已完成「${label}」授权`);
  };

  const handleDisconnect = async (id: string, label: string) => {
    const err = await controller.disconnect(id);
    if (err !== null) {
      showUndoToast(`断开失败：${err}`);
      return;
    }
    showUndoToast(`已断开「${label}」`);
  };

  const handleAddMcp = async () => {
    const name = mcpName.trim();
    const url = mcpUrl.trim();
    if (!name || !url) return;
    const err = await controller.addCustomServer(name, url, mcpToken);
    if (err !== null) {
      showUndoToast(`添加失败：${err}`);
      return;
    }
    showUndoToast(`已添加 MCP 服务器「${name}」`);
    setMcpName("");
    setMcpUrl("");
    setMcpToken("");
    setShowAddMcp(false);
  };

  const handleRefresh = () => {
    setRefreshing(true);
    controller.refresh();
    window.setTimeout(() => setRefreshing(false), 450);
  };

  const renderAppCard = (app: ConnectedAppItem) => {
    const state = controller.statusOf(app);
    const isBusy = controller.busyServer === app.id;
    return (
      <div className="mx-apps-card" key={app.id}>
        <AppBadge app={app} />
        <div className="mx-apps-card-body">
          <div className="mx-apps-card-title-row">
            <span className="mx-apps-card-name">{app.name}</span>
            <span className="mx-apps-tag">MCP</span>
          </div>
          <p className="mx-apps-card-desc">{app.description}</p>
          {app.note && <p className="mx-apps-card-note">{app.note}</p>}
        </div>
        <div className="mx-apps-card-actions">
          {app.authKind === "oauth-or-key" && state === "disconnected" && (
            <button
              type="button"
              className="mx-apps-icon-btn"
              aria-label={`使用密钥连接 ${app.name}`}
              disabled={isBusy}
              onClick={() => {
                setPendingKeyApp(app);
                setApiKeyDraft("");
              }}
            >
              <KeyRoundIcon size={13} />
            </button>
          )}
          <button
            type="button"
            className={
              state === "connected"
                ? "mx-apps-action mx-apps-action-connected"
                : state === "needs-auth"
                  ? "mx-apps-action mx-apps-action-warn"
                  : "mx-apps-action"
            }
            disabled={isBusy}
            onClick={() => {
              void handleActionClick(app);
            }}
          >
            {isBusy ? (
              "处理中…"
            ) : state === "connected" ? (
              <>
                <CheckIcon size={12} />
                已连接
              </>
            ) : state === "needs-auth" ? (
              "继续授权"
            ) : (
              "连接"
            )}
          </button>
        </div>
      </div>
    );
  };

  const renderBotAccessPanel = (appId: string) => {
    const current = props.botAccess[appId] ?? "all";
    const isAll = current === "all";
    const selectedSet = new Set(isAll ? [] : current);

    const toggleAssistant = (assistantId: string) => {
      const base = isAll ? props.assistants.map((item) => item.id) : [...current];
      const next = base.includes(assistantId)
        ? base.filter((id) => id !== assistantId)
        : [...base, assistantId];
      props.onChangeBotAccess(appId, next.length === props.assistants.length ? "all" : next);
    };

    return (
      <div className="mx-apps-access-box">
        <div className="mx-apps-access-head">
          <span>可用机器人</span>
          <button
            type="button"
            className={isAll ? "mx-apps-chip mx-apps-chip-on" : "mx-apps-chip"}
            onClick={() => props.onChangeBotAccess(appId, "all")}
          >
            全部机器人
          </button>
        </div>
        {props.assistants.length === 0 ? (
          <div className="mx-apps-access-empty">暂无已配置的机器人</div>
        ) : (
          <div className="mx-apps-bot-list">
            {props.assistants.map((assistant) => {
              const checked = isAll || selectedSet.has(assistant.id);
              return (
                <button
                  type="button"
                  key={assistant.id}
                  className={checked ? "mx-apps-bot-pill mx-apps-bot-pill-on" : "mx-apps-bot-pill"}
                  onClick={() => toggleAssistant(assistant.id)}
                >
                  <AssistantFace assistant={assistant} size={18} />
                  <span>{assistant.name}</span>
                  {checked && <CheckIcon size={12} />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const oauthFlow = controller.oauthFlow;

  const modal = (
    <div
      className="mx-popover-portal mx-apps-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="mx-apps-dialog" role="dialog" aria-modal="true" aria-label="连接应用">
        <div className="mx-apps-header">
          <div>
            <div className="mx-apps-title-row">
              {view === "connected" && (
                <button
                  type="button"
                  className="mx-apps-icon-btn"
                  aria-label="返回应用目录"
                  onClick={() => setView("browse")}
                >
                  <ArrowLeftIcon size={15} />
                </button>
              )}
              <h2 className="mx-apps-title">{view === "browse" ? "应用" : "已连接的应用"}</h2>
            </div>
            <p className="mx-apps-subtitle">
              {view === "browse"
                ? "只需连接一次应用或你自己的 MCP 服务器，再选择哪些机器人可以使用。"
                : "管理已授权的应用与 MCP 服务器，并控制每个机器人的访问范围。"}
            </p>
          </div>
          <div className="mx-apps-header-actions">
            {view === "browse" && (
              <button
                type="button"
                className="mx-apps-link-btn"
                onClick={() => setView("connected")}
              >
                <span>已连接 ({connectedCount})</span>
                <ChevronRightIcon size={14} />
              </button>
            )}
            <button
              type="button"
              className="mx-apps-icon-btn"
              aria-label="刷新应用状态"
              onClick={handleRefresh}
            >
              <RefreshCwIcon size={14} className={refreshing ? "animate-spin" : undefined} />
            </button>
            <button type="button" className="mx-apps-icon-btn" aria-label="关闭" onClick={onClose}>
              <XIcon size={15} />
            </button>
          </div>
        </div>

        {oauthFlow !== null && (
          <div className="mx-apps-key-banner">
            <div className="mx-apps-key-banner-head">
              <ExternalLinkIcon size={14} />
              <span>
                {oauthFlow.phase === "starting"
                  ? `正在为 ${oauthFlow.label} 准备 OAuth 授权…`
                  : `在浏览器完成 ${oauthFlow.label} 授权后，粘贴跳转回来的回调地址`}
              </span>
            </div>
            {oauthFlow.error && <p className="mx-apps-banner-error">{oauthFlow.error}</p>}
            {oauthFlow.authorizationUrl && (
              <div className="mx-apps-oauth-steps">
                <button
                  type="button"
                  className="mx-apps-action mx-apps-action-primary"
                  onClick={() => openExternal(oauthFlow.authorizationUrl!)}
                >
                  <ExternalLinkIcon size={12} />
                  打开 {oauthFlow.label} 授权页
                </button>
                <input
                  type="url"
                  className="mx-apps-input"
                  placeholder="粘贴浏览器跳转后的 http://127.0.0.1:… 完整地址"
                  value={callbackUrlDraft}
                  onChange={(event) => setCallbackUrlDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void handleCompleteOAuth();
                  }}
                />
                <button
                  type="button"
                  className="mx-apps-action mx-apps-action-primary"
                  disabled={!callbackUrlDraft.trim() || oauthFlow.phase === "finishing"}
                  onClick={() => {
                    void handleCompleteOAuth();
                  }}
                >
                  {oauthFlow.phase === "finishing" ? "验证中…" : "完成授权"}
                </button>
                <button type="button" className="mx-apps-action" onClick={controller.cancelOAuth}>
                  取消
                </button>
              </div>
            )}
            {!oauthFlow.authorizationUrl && oauthFlow.phase === "failed" && (
              <div className="mx-apps-key-banner-row">
                <button type="button" className="mx-apps-action" onClick={controller.cancelOAuth}>
                  关闭
                </button>
              </div>
            )}
          </div>
        )}

        {pendingKeyApp !== null && pendingKeyApp.keySpec !== undefined && (
          <div className="mx-apps-key-banner">
            <div className="mx-apps-key-banner-head">
              <KeyRoundIcon size={14} />
              <span>输入 {pendingKeyApp.name} 密钥（加密保存在本地安全存储）</span>
            </div>
            <p className="mx-apps-card-note" style={{ marginBottom: 8 }}>
              {pendingKeyApp.keySpec.hint}
            </p>
            <div className="mx-apps-key-banner-row">
              <input
                type="password"
                className="mx-apps-input"
                placeholder={pendingKeyApp.keySpec.placeholder}
                value={apiKeyDraft}
                onChange={(event) => setApiKeyDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleConfirmApiKey();
                }}
              />
              <button
                type="button"
                className="mx-apps-action mx-apps-action-primary"
                disabled={!apiKeyDraft.trim() || controller.busyServer === pendingKeyApp.id}
                onClick={() => {
                  void handleConfirmApiKey();
                }}
              >
                保存并连接
              </button>
              <button
                type="button"
                className="mx-apps-action"
                onClick={() => setPendingKeyApp(null)}
              >
                取消
              </button>
            </div>
          </div>
        )}

        {view === "browse" ? (
          <>
            <div className="mx-apps-toolbar">
              <label className="mx-apps-search">
                <SearchIcon size={14} />
                <input
                  type="text"
                  placeholder="搜索应用、邮箱、Notion 或 MCP…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="mx-apps-search-clear"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                  >
                    <XIcon size={12} />
                  </button>
                )}
              </label>

              <div className="mx-apps-pills" role="tablist" aria-label="应用分类">
                {CONNECTED_APP_CATEGORIES.map((item) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === item.id}
                    key={item.id}
                    className={
                      category === item.id ? "mx-apps-pill mx-apps-pill-on" : "mx-apps-pill"
                    }
                    onClick={() => setCategory(item.id)}
                  >
                    {item.id === "mcp" && <ServerIcon size={12} />}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="mx-apps-scroll">
              {category === "mcp" && (
                <section className="mx-apps-section">
                  <div className="mx-apps-section-head">
                    <h3>自定义 MCP 服务器</h3>
                    <button
                      type="button"
                      className="mx-apps-link-btn"
                      onClick={() => setShowAddMcp((current) => !current)}
                    >
                      <PlusIcon size={13} />
                      <span>添加服务器</span>
                    </button>
                  </div>

                  {showAddMcp && (
                    <div className="mx-apps-mcp-form">
                      <input
                        type="text"
                        className="mx-apps-input"
                        placeholder="名称（如：company-docs）"
                        value={mcpName}
                        onChange={(event) => setMcpName(event.target.value)}
                      />
                      <input
                        type="url"
                        className="mx-apps-input"
                        placeholder="HTTP MCP 地址（https://…/mcp）"
                        value={mcpUrl}
                        onChange={(event) => setMcpUrl(event.target.value)}
                      />
                      <input
                        type="password"
                        className="mx-apps-input"
                        placeholder="Bearer Token（可选）"
                        value={mcpToken}
                        onChange={(event) => setMcpToken(event.target.value)}
                      />
                      <button
                        type="button"
                        className="mx-apps-action mx-apps-action-primary"
                        disabled={!mcpName.trim() || !mcpUrl.trim()}
                        onClick={() => {
                          void handleAddMcp();
                        }}
                      >
                        添加
                      </button>
                    </div>
                  )}

                  {controller.customServers.length > 0 && (
                    <div className="mx-apps-grid">
                      {controller.customServers.map((server) => (
                        <div className="mx-apps-card" key={server.id}>
                          <span className="mx-apps-badge mx-apps-badge-mcp" aria-hidden="true">
                            <ServerIcon size={15} />
                          </span>
                          <div className="mx-apps-card-body">
                            <div className="mx-apps-card-title-row">
                              <span className="mx-apps-card-name">{server.name}</span>
                              <span className="mx-apps-tag">MCP</span>
                            </div>
                            <p className="mx-apps-card-desc">{server.url}</p>
                          </div>
                          <button
                            type="button"
                            className="mx-apps-icon-btn"
                            aria-label={`移除 ${server.name}`}
                            onClick={() => {
                              void handleDisconnect(server.id, server.name);
                            }}
                          >
                            <Trash2Icon size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {recommendedApps.length > 0 && (
                <section className="mx-apps-section">
                  <div className="mx-apps-section-head">
                    <h3>为你推荐</h3>
                    <span className="mx-apps-section-hint">
                      {controller.isLive ? "通过 T3 MCP 网关安全托管凭据" : "模拟预览模式"}
                    </span>
                  </div>
                  <div className="mx-apps-grid">{recommendedApps.map(renderAppCard)}</div>
                </section>
              )}

              {otherApps.length > 0 && (
                <section className="mx-apps-section">
                  {recommendedApps.length > 0 && (
                    <div className="mx-apps-section-head">
                      <h3>更多应用</h3>
                    </div>
                  )}
                  <div className="mx-apps-grid">{otherApps.map(renderAppCard)}</div>
                </section>
              )}

              {filteredApps.length === 0 && (
                <div className="mx-apps-empty">没有找到匹配「{query}」的应用</div>
              )}
            </div>
          </>
        ) : (
          <div className="mx-apps-scroll">
            {connectedCatalogApps.length === 0 && controller.customServers.length === 0 ? (
              <div className="mx-apps-empty">还没有连接任何应用，返回目录选择一个开始吧。</div>
            ) : (
              <div className="mx-apps-connected-list">
                {connectedCatalogApps.map((app) => {
                  const state = controller.statusOf(app);
                  const access = props.botAccess[app.id] ?? "all";
                  const accessLabel =
                    access === "all" ? "全部机器人可用" : `已授权 ${access.length} 个机器人`;
                  const expanded = expandedAccessId === app.id;
                  return (
                    <div className="mx-apps-connected-item" key={app.id}>
                      <div className="mx-apps-connected-row">
                        <AppBadge app={app} />
                        <div className="mx-apps-card-body">
                          <div className="mx-apps-card-title-row">
                            <span className="mx-apps-card-name">{app.name}</span>
                            <span
                              className={
                                state === "connected"
                                  ? "mx-apps-status-dot"
                                  : "mx-apps-status-dot mx-apps-status-dot-warn"
                              }
                            />
                            <span className="mx-apps-access-summary">
                              {state === "needs-auth" ? "待完成授权" : accessLabel}
                            </span>
                          </div>
                          <p className="mx-apps-card-desc">{app.description}</p>
                        </div>
                        <div className="mx-apps-connected-actions">
                          {state === "needs-auth" && (
                            <button
                              type="button"
                              className="mx-apps-action mx-apps-action-warn"
                              onClick={() => {
                                void handleActionClick(app);
                              }}
                            >
                              继续授权
                            </button>
                          )}
                          <button
                            type="button"
                            className="mx-apps-action"
                            onClick={() => setExpandedAccessId(expanded ? null : app.id)}
                          >
                            {expanded ? "收起权限" : "机器人权限"}
                          </button>
                          <button
                            type="button"
                            className="mx-apps-action mx-apps-action-danger"
                            onClick={() => {
                              void handleDisconnect(app.id, app.name);
                            }}
                          >
                            断开
                          </button>
                        </div>
                      </div>
                      {expanded && renderBotAccessPanel(app.id)}
                    </div>
                  );
                })}

                {controller.customServers.map((server) => {
                  const access = props.botAccess[server.id] ?? "all";
                  const accessLabel =
                    access === "all" ? "全部机器人可用" : `已授权 ${access.length} 个机器人`;
                  const expanded = expandedAccessId === server.id;
                  return (
                    <div className="mx-apps-connected-item" key={server.id}>
                      <div className="mx-apps-connected-row">
                        <span className="mx-apps-badge mx-apps-badge-mcp" aria-hidden="true">
                          <ServerIcon size={15} />
                        </span>
                        <div className="mx-apps-card-body">
                          <div className="mx-apps-card-title-row">
                            <span className="mx-apps-card-name">{server.name}</span>
                            <span className="mx-apps-tag">MCP</span>
                            <span className="mx-apps-access-summary">{accessLabel}</span>
                          </div>
                          <p className="mx-apps-card-desc">{server.url}</p>
                        </div>
                        <div className="mx-apps-connected-actions">
                          <button
                            type="button"
                            className="mx-apps-action"
                            onClick={() => setExpandedAccessId(expanded ? null : server.id)}
                          >
                            {expanded ? "收起权限" : "机器人权限"}
                          </button>
                          <button
                            type="button"
                            className="mx-apps-action mx-apps-action-danger"
                            onClick={() => {
                              void handleDisconnect(server.id, server.name);
                            }}
                          >
                            移除
                          </button>
                        </div>
                      </div>
                      {expanded && renderBotAccessPanel(server.id)}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
