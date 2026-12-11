import { msg, part, plural, useGT, useMessages } from "gt-react";
import { Undo2Icon } from "lucide-react";

import { undoLatestThreadAction, useThreadUndoNotice } from "~/hooks/showThreadUndoNotice";

const NOTICE_SUMMARY = {
  Settled: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Settled thread",
        other: part`Settled ${{ count }} threads`,
      },
    )}`,
  Snoozed: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Snoozed thread",
        other: part`Snoozed ${{ count }} threads`,
      },
    )}`,
  Unpinned: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Unpinned thread",
        other: part`Unpinned ${{ count }} threads`,
      },
    )}`,
  Archived: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Archived thread",
        other: part`Archived ${{ count }} threads`,
      },
    )}`,
  Discarded: ({ count }: { count: number }) =>
    msg`${plural(
      { count },
      {
        "=1": "Discarded draft",
        other: part`Discarded ${{ count }} drafts`,
      },
    )}`,
};

export function MobileThreadUndoNotice() {
  const notice = useThreadUndoNotice((state) => state.notice);
  const gt = useGT();
  const messages = useMessages();

  if (notice === null) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+78px)] z-40 flex justify-center md:hidden"
    >
      <div className="mobile-glass-dock-pill pointer-events-auto flex items-center gap-3 rounded-full py-2 pr-2.5 pl-4 text-xs text-foreground">
        <span className="font-medium">
          {messages(NOTICE_SUMMARY[notice.action]({ count: notice.count }))}
        </span>
        <button
          type="button"
          onClick={() => undoLatestThreadAction()}
          className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition-opacity active:opacity-80"
        >
          <Undo2Icon className="size-3" aria-hidden="true" />
          <span>{gt`Undo`}</span>
        </button>
      </div>
    </div>
  );
}
