import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { SpaceRoomAvatarView } from "./BotFaceIcon";
import { deriveSpaceRooms, formatSpaceRelativeTime, type SpaceRoomItem } from "./spaceModel";
import { useSpaceRoomPrefs } from "./spaceRoomPrefs";
import { useBotSpace } from "./useBotSpace";

const UNDO_TIMEOUT_MS = 4500;

function RoomAvatar(props: { readonly room: SpaceRoomItem; readonly size: number }) {
  return <SpaceRoomAvatarView avatar={props.room.avatar} size={props.size} />;
}

function SpaceRoomRow(props: {
  readonly room: SpaceRoomItem;
  readonly pinned: boolean;
  readonly showSeparator: boolean;
  readonly onPress: () => void;
  readonly onTogglePin: () => void;
  readonly onCollapse: () => void;
  readonly onWillOpen: (methods: SwipeableMethods) => void;
}) {
  const gt = useGT();
  const { colors } = useControlTheme();
  const swipeRef = useRef<SwipeableMethods>(null);
  const { room } = props;
  const timeLabel = formatSpaceRelativeTime(room.lastAtMs);
  const pinLabel = props.pinned ? gt`Unpin` : gt`Pin`;
  const collapseLabel = gt`Collapse`;

  const renderRightActions = () => (
    <View className="flex-row items-center pr-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={pinLabel}
        onPress={() => {
          swipeRef.current?.close();
          void Haptics.selectionAsync();
          props.onTogglePin();
        }}
        className="h-14 w-[70px] items-center justify-center gap-1 rounded-l-[14px] bg-primary/15 active:opacity-75"
      >
        <SymbolView
          name={props.pinned ? "pin.slash" : "pin"}
          size={16}
          tintColor={colors["--color-primary"]}
        />
        <Text className="text-[11px] font-t3-semibold text-primary">{pinLabel}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={collapseLabel}
        onPress={() => {
          swipeRef.current?.close();
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          props.onCollapse();
        }}
        className="h-14 w-[70px] items-center justify-center gap-1 rounded-r-[14px] bg-primary/15 active:opacity-75"
      >
        <SymbolView name="chevron.down" size={16} tintColor={colors["--color-primary"]} />
        <Text className="text-[11px] font-t3-semibold text-primary">{collapseLabel}</Text>
      </Pressable>
    </View>
  );

  return (
    <View>
      {props.showSeparator ? <View className="ml-[72px] mr-[18px] h-px bg-separator" /> : null}
      <ReanimatedSwipeable
        ref={swipeRef}
        friction={2}
        rightThreshold={40}
        overshootRight={false}
        onSwipeableWillOpen={() => {
          if (swipeRef.current) props.onWillOpen(swipeRef.current);
        }}
        renderRightActions={renderRightActions}
      >
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={room.title}
          className="flex-row items-center gap-3.5 bg-screen px-[18px] py-3.5"
          onPress={props.onPress}
        >
          <View className="relative h-11 w-11 items-center justify-center">
            <RoomAvatar room={room} size={42} />
            {room.status === "working" ? (
              <View className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-screen bg-primary" />
            ) : room.status === "waiting" ? (
              <View className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-screen bg-warning-foreground" />
            ) : null}
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-baseline justify-between gap-2">
              <Text
                className="flex-1 text-[16px] font-t3-semibold text-foreground"
                numberOfLines={1}
              >
                {room.title}
              </Text>
              {timeLabel ? (
                <Text className="text-[12px] text-foreground-tertiary">{timeLabel}</Text>
              ) : null}
            </View>
            <View className="flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-[13.5px] text-foreground-muted" numberOfLines={1}>
                {room.unreadMentions > 0 ? (
                  <Text className="font-t3-semibold text-warning-foreground">[有人@我] </Text>
                ) : null}
                {room.preview}
              </Text>
              {room.unread > 0 ? (
                <View className="min-w-[20px] items-center justify-center rounded-full bg-primary px-1.5 py-0.5">
                  <Text className="text-[11px] font-t3-semibold text-primary-foreground">
                    {room.unread > 99 ? "99+" : room.unread}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </RowPressable>
      </ReanimatedSwipeable>
    </View>
  );
}

function SpaceShelfHeader(props: { readonly title: string; readonly first?: boolean }) {
  return (
    <View className={props.first ? "px-[18px] pb-1.5 pt-1" : "px-[18px] pb-1.5 pt-4"}>
      <Text className="text-[12px] font-t3-semibold text-foreground-tertiary">{props.title}</Text>
    </View>
  );
}

export function SpaceScreen() {
  const gt = useGT();
  const topInset = useContentTopInset();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  const selectDetail = useSelectWorkspaceDetail();
  const query = useWorkspaceTabsSelector((state) => state.tabs.space.query) ?? "";
  const space = useBotSpace();
  const prefs = useSpaceRoomPrefs(space.environmentId);
  const [undoBanner, setUndoBanner] = useState<{
    readonly roomId: string;
    readonly title: string;
  } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openSwipeRef = useRef<SwipeableMethods | null>(null);

  const bottomPadding = Math.max(workspace?.bottomClearance ?? 0, insets.bottom + 84);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the undo banner timer when the list unmounts
  useEffect(
    () => () => {
      if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
    },
    [],
  );

  const clearUndoTimer = () => {
    if (undoTimerRef.current !== null) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = null;
  };

  /** Collapsed rooms come back on Undo, so the offer stays only as long as someone could still tap it. */
  const collapseRoom = (room: SpaceRoomItem) => {
    prefs.dismiss(room.id, Math.max(Date.now(), room.lastAtMs));
    setUndoBanner({ roomId: room.id, title: room.title });
    clearUndoTimer();
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      setUndoBanner(null);
    }, UNDO_TIMEOUT_MS);
  };

  const openRoom = (channelId: string) => {
    openSwipeRef.current?.close();
    if (!space.environmentId) return;
    selectDetail({
      name: "SpaceRoom",
      params: { environmentId: String(space.environmentId), channelId },
    });
  };

  const shelves = space.snapshot ? deriveSpaceRooms(space.snapshot, query) : null;
  const allRooms = shelves ? [...shelves.active, ...shelves.all] : [];

  const isDismissed = (room: SpaceRoomItem) => {
    const dismissedAt = prefs.dismissedAt(room.id);
    if (dismissedAt === undefined) return false;
    // Automatically reappear if unread messages or newer activity arrives after removal.
    if (room.lastAtMs > dismissedAt) return false;
    return true;
  };

  const dismissedCount = allRooms.filter(isDismissed).length;
  const visibleRooms =
    query.trim().length > 0 ? allRooms : allRooms.filter((room) => !isDismissed(room));

  const pinnedSet = new Set(
    allRooms.filter((room) => prefs.isPinned(room.id)).map((room) => room.id),
  );
  const pinnedRooms =
    query.trim().length > 0 ? [] : visibleRooms.filter((room) => prefs.isPinned(room.id));

  const hasRooms = visibleRooms.length > 0;

  return (
    <ScreenContent surface="screen">
      <View className="flex-1 bg-screen">
        <NativeScrollView
          className="flex-1 bg-screen"
          contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "never" : undefined}
          contentContainerStyle={{
            paddingTop: topInset + 4,
            paddingBottom: bottomPadding,
            flexGrow: 1,
          }}
          refreshControl={
            <RefreshControl
              refreshing={space.isPending && space.snapshot !== null}
              onRefresh={space.refresh}
            />
          }
          onScrollBeginDrag={() => openSwipeRef.current?.close()}
          onScroll={(event) => {
            workspace?.recordScrollOffset("space", event.nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={16}
        >
          {space.error ? (
            <View className="px-4 pb-2">
              <ErrorBanner message={space.error} />
            </View>
          ) : null}

          {space.environmentId === null ? (
            <View className="flex-1 justify-center px-6">
              <EmptyState
                title={gt`No Otto server connected`}
                detail={gt`Pair with your Mac or desktop Otto server over LAN or Tailscale to view Space.`}
                variant="plain"
              />
            </View>
          ) : space.snapshot === null && space.isPending ? (
            <View className="flex-1 items-center justify-center py-12">
              <AppActivityIndicator />
            </View>
          ) : !hasRooms && dismissedCount === 0 ? (
            <View className="flex-1 justify-center px-6">
              <EmptyState
                title={query.trim() ? gt`No matching conversations` : gt`No channels yet`}
                detail={
                  query.trim()
                    ? gt`Try another keyword.`
                    : gt`Assistants and channels from your Otto Space will appear here.`
                }
                variant="plain"
              />
            </View>
          ) : (
            <View>
              {pinnedRooms.length > 0 ? (
                <View className="pb-2">
                  <SpaceShelfHeader title={gt`Pinned`} first />
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ paddingHorizontal: 16, gap: 10, paddingVertical: 4 }}
                  >
                    {pinnedRooms.map((room) => (
                      <Pressable
                        key={`pin:${room.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={room.title}
                        onPress={() => openRoom(room.id)}
                        className="w-[82px] items-center gap-2 rounded-[20px] border border-border bg-grouped-card px-2 py-3 active:opacity-75"
                      >
                        <View className="relative h-11 w-11 items-center justify-center">
                          <RoomAvatar room={room} size={40} />
                          {room.unread > 0 ? (
                            <View className="absolute -right-1 -top-1 min-w-[18px] items-center justify-center rounded-full bg-primary px-1 py-0.5">
                              <Text className="text-[10px] font-t3-bold text-primary-foreground">
                                {room.unread > 99 ? "99+" : room.unread}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text
                          className="text-center text-[12.5px] font-t3-medium text-foreground"
                          numberOfLines={1}
                        >
                          {room.title}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              ) : null}

              <SpaceShelfHeader title={gt`Recent`} first={pinnedRooms.length === 0} />
              {visibleRooms.map((room, index) => (
                <SpaceRoomRow
                  key={room.id}
                  room={room}
                  pinned={pinnedSet.has(room.id)}
                  showSeparator={index > 0}
                  onPress={() => openRoom(room.id)}
                  onTogglePin={() => prefs.togglePinned(room.id)}
                  onCollapse={() => collapseRoom(room)}
                  onWillOpen={(methods) => {
                    if (openSwipeRef.current && openSwipeRef.current !== methods) {
                      openSwipeRef.current.close();
                    }
                    openSwipeRef.current = methods;
                  }}
                />
              ))}

              {dismissedCount > 0 && query.trim().length === 0 ? (
                <View className="items-center pt-5">
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      clearUndoTimer();
                      prefs.restoreAll(allRooms.map((room) => room.id));
                      setUndoBanner(null);
                    }}
                    className="rounded-full border border-border bg-grouped-card px-4 py-2 active:opacity-75"
                  >
                    <Text className="text-[12.5px] font-t3-medium text-foreground-muted">
                      {gt`Restore ${{ count: dismissedCount }} collapsed`}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          )}
        </NativeScrollView>

        {undoBanner ? (
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              bottom: Math.max(workspace?.bottomClearance ?? 0, insets.bottom + 76),
            }}
          >
            <GlassSurface className="flex-row items-center justify-between gap-3 rounded-full px-4 py-2.5">
              <Text className="flex-1 text-[13.5px] text-foreground" numberOfLines={1}>
                {gt`Collapsed ${{ room: undoBanner.title }}`}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  clearUndoTimer();
                  prefs.restore(undoBanner.roomId);
                  setUndoBanner(null);
                }}
                className="rounded-full bg-primary/15 px-3 py-1 active:opacity-75"
              >
                <Text className="text-[13px] font-t3-semibold text-primary">{gt`Undo`}</Text>
              </Pressable>
            </GlassSurface>
          </View>
        ) : null}
      </View>
    </ScreenContent>
  );
}
