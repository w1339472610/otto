import { PlusIcon } from "lucide-react";

export function LoadEarlierMessages(props: {
  readonly hiddenCount: number;
  readonly step: number;
  readonly loading?: boolean;
  readonly onLoad: () => void;
}) {
  if (props.hiddenCount <= 0) return null;
  const loading = props.loading === true;
  const nextBatch = Math.min(props.hiddenCount, props.step);
  const label = loading
    ? "正在加载更早消息…"
    : props.hiddenCount > props.step
      ? "加载更早消息"
      : "加载全部更早消息";

  return (
    <div className="mx-load-earlier-wrap">
      <button
        type="button"
        className="mx-load-earlier"
        disabled={loading}
        aria-busy={loading || undefined}
        onClick={props.onLoad}
        aria-label={
          loading
            ? "正在加载更早消息"
            : `加载更早的 ${nextBatch} 条消息，还有 ${props.hiddenCount} 条`
        }
      >
        <span className="mx-load-earlier-icon" aria-hidden="true">
          <PlusIcon className="size-3" strokeWidth={2.4} />
        </span>
        <span className="mx-load-earlier-label">{label}</span>
        <span className="mx-load-earlier-count">还有 {props.hiddenCount} 条</span>
      </button>
    </div>
  );
}
