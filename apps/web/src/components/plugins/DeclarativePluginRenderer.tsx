import type { PluginUiNode, PluginUiTone } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import { cn } from "~/lib/utils";
import { PluginIcon } from "./PluginIcon";

export type PluginActionHandler = (
  actionId: string,
  payload?: Readonly<Record<string, unknown>>,
) => void | Promise<void>;

function toneTextClass(tone?: PluginUiTone): string {
  switch (tone) {
    case "muted":
      return "text-muted-foreground";
    case "accent":
      return "text-primary";
    case "success":
      return "text-success";
    case "warning":
      return "text-warning";
    case "danger":
      return "text-destructive";
    default:
      return "text-foreground";
  }
}

function badgeVariantForTone(
  tone?: PluginUiTone,
): "default" | "secondary" | "destructive" | "outline" {
  switch (tone) {
    case "accent":
      return "default";
    case "danger":
      return "destructive";
    case "muted":
      return "outline";
    default:
      return "secondary";
  }
}

function pluginUiNodeKey(node: PluginUiNode): string {
  switch (node.type) {
    case "text":
      return `text:${node.text}`;
    case "badge":
      return `badge:${node.label}`;
    case "button":
      return `button:${node.actionId}:${node.label}`;
    case "input":
      return `input:${node.name}:${node.submitActionId}`;
    case "list":
      return `list:${node.items.map((i) => i.id).join(",")}:${node.emptyText ?? ""}`;
    case "card":
      return `card:${node.title ?? ""}:${node.subtitle ?? ""}:${node.children.length}`;
    case "stack":
      return `stack:${node.direction ?? "v"}:${node.children.length}`;
    case "progress":
      return `progress:${node.label ?? ""}:${node.value}`;
    case "empty":
      return `empty:${node.title}`;
    case "divider":
      return "divider";
  }
}

function PluginInputRow({
  node,
  busy,
  onAction,
}: {
  readonly node: Extract<PluginUiNode, { type: "input" }>;
  readonly busy: boolean;
  readonly onAction: PluginActionHandler;
}) {
  const gt = useGT();
  const [value, setValue] = useState(node.value ?? "");

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    setValue("");
    void onAction(node.submitActionId, { name: node.name, value: trimmed });
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
      <Input
        size="sm"
        value={value}
        placeholder={node.placeholder}
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
        className="min-w-0 flex-1"
      />
      <Button type="submit" size="xs" variant="secondary" disabled={busy || !value.trim()}>
        {node.submitLabel ?? gt`Add`}
      </Button>
    </form>
  );
}

function RenderPluginUiNode({
  node,
  busy,
  onAction,
}: {
  readonly node: PluginUiNode;
  readonly busy: boolean;
  readonly onAction: PluginActionHandler;
}) {
  switch (node.type) {
    case "stack": {
      const gapClass = node.gap === "md" ? "gap-3" : node.gap === "xs" ? "gap-1" : "gap-2";
      const alignClass =
        node.align === "center"
          ? "items-center"
          : node.align === "end"
            ? "items-end"
            : node.align === "start"
              ? "items-start"
              : "items-stretch";
      const justifyClass =
        node.justify === "between"
          ? "justify-between"
          : node.justify === "end"
            ? "justify-end"
            : "justify-start";
      return (
        <div
          className={cn(
            "flex min-w-0",
            node.direction === "horizontal" ? "flex-row" : "flex-col",
            gapClass,
            alignClass,
            justifyClass,
          )}
        >
          {node.children.map((child) => (
            <RenderPluginUiNode
              key={pluginUiNodeKey(child)}
              node={child}
              busy={busy}
              onAction={onAction}
            />
          ))}
        </div>
      );
    }

    case "card":
      return (
        <div className="rounded-lg border border-border bg-card/60 p-3">
          {node.title ? (
            <div className="mb-2">
              <div className="text-xs font-medium text-foreground">{node.title}</div>
              {node.subtitle ? (
                <div className="text-2xs text-muted-foreground">{node.subtitle}</div>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            {node.children.map((child) => (
              <RenderPluginUiNode
                key={pluginUiNodeKey(child)}
                node={child}
                busy={busy}
                onAction={onAction}
              />
            ))}
          </div>
        </div>
      );

    case "text":
      return (
        <p
          className={cn(
            toneTextClass(node.tone),
            node.size === "xs" ? "text-xs" : node.size === "md" ? "text-sm" : "text-xs",
            node.weight === "semibold"
              ? "font-semibold"
              : node.weight === "medium"
                ? "font-medium"
                : "font-normal",
            node.truncate && "truncate",
          )}
        >
          {node.text}
        </p>
      );

    case "badge":
      return (
        <Badge size="sm" variant={badgeVariantForTone(node.tone)}>
          {node.label}
        </Badge>
      );

    case "button":
      return (
        <Button
          type="button"
          size={node.size ?? "xs"}
          variant={node.variant ?? "secondary"}
          disabled={busy || node.disabled}
          onClick={() => void onAction(node.actionId, node.payload)}
        >
          {node.icon ? <PluginIcon name={node.icon} className="size-3.5" /> : null}
          <span>{node.label}</span>
        </Button>
      );

    case "input":
      return <PluginInputRow node={node} busy={busy} onAction={onAction} />;

    case "list":
      if (node.items.length === 0) {
        return node.emptyText ? (
          <div className="py-1 text-xs text-muted-foreground">{node.emptyText}</div>
        ) : null;
      }
      return (
        <ul className="flex flex-col gap-1">
          {node.items.map((item) => (
            <li
              key={item.id}
              className="group flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-sidebar-row-hover"
            >
              {item.toggleActionId !== undefined ? (
                <Checkbox
                  checked={Boolean(item.checked)}
                  disabled={busy}
                  onCheckedChange={() => {
                    if (item.toggleActionId) {
                      void onAction(item.toggleActionId, item.payload);
                    }
                  }}
                />
              ) : item.icon ? (
                <PluginIcon name={item.icon} className="size-3.5 shrink-0 text-muted-foreground" />
              ) : null}

              {item.actionId ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (item.actionId) {
                      void onAction(item.actionId, item.payload);
                    }
                  }}
                  className="min-w-0 flex-1 cursor-pointer text-left"
                >
                  <div
                    className={cn(
                      "truncate text-foreground",
                      item.checked && "text-muted-foreground line-through",
                    )}
                  >
                    {item.title}
                  </div>
                  {item.subtitle ? (
                    <div className="truncate text-2xs text-muted-foreground">{item.subtitle}</div>
                  ) : null}
                </button>
              ) : (
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      "truncate text-foreground",
                      item.checked && "text-muted-foreground line-through",
                    )}
                  >
                    {item.title}
                  </div>
                  {item.subtitle ? (
                    <div className="truncate text-2xs text-muted-foreground">{item.subtitle}</div>
                  ) : null}
                </div>
              )}

              {item.badge ? (
                <Badge size="sm" variant={badgeVariantForTone(item.badgeTone)}>
                  {item.badge}
                </Badge>
              ) : null}

              {item.secondaryAction ? (
                <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={item.secondaryAction.label}
                    disabled={busy}
                    onClick={() => {
                      if (item.secondaryAction) {
                        void onAction(item.secondaryAction.actionId, item.secondaryAction.payload);
                      }
                    }}
                  >
                    <PluginIcon name={item.secondaryAction.icon} className="size-3" />
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      );

    case "progress": {
      const max = node.max && node.max > 0 ? node.max : 100;
      const pct = Math.max(0, Math.min(100, (node.value / max) * 100));
      return (
        <div className="flex flex-col gap-1">
          {node.label ? <div className="text-2xs text-muted-foreground">{node.label}</div> : null}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
        </div>
      );
    }

    case "divider":
      return <Separator />;

    case "empty":
      return (
        <div className="flex flex-col items-start gap-1.5 rounded-md border border-dashed border-border p-3">
          <div className="text-xs font-medium text-foreground">{node.title}</div>
          {node.description ? (
            <div className="text-xs text-muted-foreground">{node.description}</div>
          ) : null}
          {node.action ? (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (node.action) {
                  void onAction(node.action.actionId, node.action.payload);
                }
              }}
            >
              {node.action.label}
            </Button>
          ) : null}
        </div>
      );
  }
}

export function DeclarativePluginRenderer({
  nodes,
  busy = false,
  onAction,
}: {
  readonly nodes: ReadonlyArray<PluginUiNode>;
  readonly busy?: boolean | undefined;
  readonly onAction: PluginActionHandler;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {nodes.map((node) => (
        <RenderPluginUiNode
          key={pluginUiNodeKey(node)}
          node={node}
          busy={busy}
          onAction={onAction}
        />
      ))}
    </div>
  );
}
