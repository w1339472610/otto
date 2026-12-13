import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useSheetDragToDismiss } from "./useSheetDragToDismiss";

export function MobileBottomSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}) {
  const drag = useSheetDragToDismiss(() => props.onOpenChange(false));
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[69] bg-black/25 backdrop-blur-xs transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/50" />
        <Dialog.Viewport className="fixed inset-0 z-[70] flex items-end justify-center p-2.5">
          <Dialog.Popup
            {...drag.props}
            style={drag.style}
            data-mobile-bottom-sheet=""
            className="mobile-bottom-sheet scrollbar-gutter-both relative max-h-[80dvh] w-full max-w-md select-none overflow-y-auto overscroll-contain rounded-4xl px-2.5 pt-2.5 text-foreground outline-none transition-transform duration-250 ease-out will-change-transform [-webkit-touch-callout:none] data-ending-style:translate-y-full data-starting-style:translate-y-full"
          >
            <div className="mx-auto mb-2.5 h-1 w-9 rounded-full bg-foreground/20" aria-hidden />
            <Dialog.Title className="px-4 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">
              {props.title}
            </Dialog.Title>
            {props.description ? (
              <Dialog.Description className="px-4 pb-2 text-xs text-muted-foreground/80">
                {props.description}
              </Dialog.Description>
            ) : null}
            <div className="flex flex-col">{props.children}</div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function MobileBottomSheetItem(props: {
  readonly icon?: ReactNode;
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly trailing?: ReactNode;
  readonly tone?: "default" | "danger";
  readonly selected?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={cn(
        "flex min-h-[50px] w-full items-center gap-3.5 rounded-2xl px-4 py-2.5 text-left text-base font-medium transition-colors active:bg-foreground/[0.06]",
        props.tone === "danger"
          ? "text-destructive-foreground"
          : props.selected
            ? "text-primary"
            : "text-foreground",
      )}
    >
      {props.icon ? <span className="shrink-0 opacity-85">{props.icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{props.label}</span>
        {props.description ? (
          <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
            {props.description}
          </span>
        ) : null}
      </span>
      {props.trailing ? (
        <span className="shrink-0 text-xs text-muted-foreground">{props.trailing}</span>
      ) : null}
    </button>
  );
}

export function MobileBottomSheetSeparator() {
  return <div className="mx-3.5 my-1.5 h-px bg-border/65" aria-hidden="true" />;
}
