import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useSpaceRoomPrefs(environmentId: string | null) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const entries = AsyncResult.isSuccess(preferences)
    ? (preferences.value.spaceRoomPreferences ?? {})
    : {};
  const key = (roomId: string) => JSON.stringify([environmentId, roomId]);
  const update = (
    roomId: string,
    change: (current: { readonly pinned: boolean; readonly dismissedAt?: number }) => {
      readonly pinned: boolean;
      readonly dismissedAt?: number;
    },
  ) => {
    if (environmentId === null) return;
    void save({
      transform: (current) => {
        const rooms = current.spaceRoomPreferences ?? {};
        const roomKey = key(roomId);
        return {
          spaceRoomPreferences: {
            ...rooms,
            [roomKey]: change(rooms[roomKey] ?? { pinned: false }),
          },
        };
      },
    });
  };
  return {
    isPinned: (roomId: string) => entries[key(roomId)]?.pinned === true,
    dismissedAt: (roomId: string) => entries[key(roomId)]?.dismissedAt,
    togglePinned: (roomId: string) =>
      update(roomId, (current) => ({ ...current, pinned: !current.pinned })),
    dismiss: (roomId: string, atMs: number) =>
      update(roomId, (current) => ({ ...current, dismissedAt: atMs })),
    restore: (roomId: string) => update(roomId, (current) => ({ pinned: current.pinned })),
    restoreAll: (roomIds: readonly string[]) => {
      if (environmentId === null) return;
      void save({
        transform: (current) => {
          const rooms = { ...current.spaceRoomPreferences };
          for (const id of roomIds) rooms[key(id)] = { pinned: rooms[key(id)]?.pinned ?? false };
          return { spaceRoomPreferences: rooms };
        },
      });
    },
  };
}
