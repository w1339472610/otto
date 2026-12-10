import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { useTallEnoughToFold } from "~/components/chat/useTallEnoughToFold";
import { Button } from "~/components/ui/button";

export function CollapsibleMessageBody({
  children,
  onExpand,
}: {
  readonly children: ReactNode;
  readonly onExpand?: (() => void) | undefined;
}) {
  const gt = useGT();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const { ref, tallEnough } = useTallEnoughToFold(true, {
    minimumHeightRem: 16,
    deferUpdate: true,
  });
  const collapsed = tallEnough && !expanded;
  const expand = () => {
    onExpand?.();
    setExpanded(true);
  };

  return (
    <div className="min-w-0">
      <div
        id={id}
        className={
          collapsed
            ? "max-h-[15rem] overflow-clip [mask-image:linear-gradient(to_bottom,black_calc(100%_-_3rem),transparent)]"
            : undefined
        }
        onFocusCapture={(event) => {
          if (
            collapsed &&
            event.target.getBoundingClientRect().bottom >
              event.currentTarget.getBoundingClientRect().bottom
          ) {
            const target = event.target;
            expand();
            requestAnimationFrame(() => {
              if (document.activeElement === target) target.scrollIntoView({ block: "nearest" });
            });
          }
        }}
      >
        <div ref={ref} className="flow-root">
          {children}
        </div>
      </div>
      {tallEnough && (
        <Button
          variant="ghost-muted"
          size="xs"
          className="mt-1 -ml-2"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={(event) => {
            if (expanded) {
              const button = event.currentTarget;
              flushSync(() => setExpanded(false));
              button.scrollIntoView({ block: "nearest" });
            } else {
              expand();
            }
          }}
        >
          {expanded
            ? gt({ context: "Mira message body" })`Show less`
            : gt({ context: "Mira message body" })`Show full message`}
          {expanded ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
        </Button>
      )}
    </div>
  );
}
