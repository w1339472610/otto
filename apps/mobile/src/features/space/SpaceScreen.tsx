import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { BotFaceIcon, SpaceChannelIcon } from "./BotFaceIcon";
import { deriveSpaceRooms, formatSpaceRelativeTime, type SpaceRoomItem } from "./spaceModel";
import { useBotSpace } from "./useBotSpace";

function SpaceRoomRow(props: {
  readonly room: SpaceRoomItem;
  readonly showSeparator: boolean;
  readonly onPress: () => void;
}) {
  const { room } = props;
  const timeLabel = formatSpaceRelativeTime(room.lastAtMs);
  return (
    <View>
      {props.showSeparator ? <View className="ml-[66px] mr-[18px] h-px bg-separator" /> : null}
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={room.title}
        className="flex-row items-center gap-3 px-[18px] py-3"
        onPress={props.onPress}
      >
        <View
          className={
            room.kind === "dm"
              ? "h-9 w-9 items-center justify-center rounded-full border border-border bg-grouped-card"
              : "h-9 w-9 items-center justify-center rounded-[11px] border border-border bg-grouped-card"
          }
        >
          {room.kind === "dm" ? (
            <BotFaceIcon shape={room.avatarShape} size={20} />
          ) : (
            <SpaceChannelIcon size={16} />
          )}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-baseline justify-between gap-2">
            <Text className="flex-1 text-[15px] font-t3-medium text-foreground" numberOfLines={1}>
              {room.title}
            </Text>
            {timeLabel ? (
              <Text className="text-[11.5px] text-foreground-tertiary">{timeLabel}</Text>
            ) : null}
          </View>
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
              {room.status === "working" ? (
                <View className="h-[7px] w-[7px] rounded-full bg-primary" />
              ) : room.status === "waiting" ? (
                <View className="h-[7px] w-[7px] rounded-full bg-warning-foreground" />
              ) : null}
              <Text className="flex-1 text-[13px] text-foreground-muted" numberOfLines={1}>
                {room.unreadMentions > 0 ? (
                  <Text className="font-t3-semibold text-warning-foreground">[有人@我] </Text>
                ) : null}
                {room.preview}
              </Text>
            </View>
            {room.unread > 0 ? (
              <View className="min-w-[18px] items-center justify-center rounded-full bg-prominent-action px-1.5 py-0.5">
                <Text className="text-[10.5px] font-t3-semibold text-prominent-action-foreground">
                  {room.unread > 99 ? "99+" : room.unread}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </RowPressable>
    </View>
  );
}

function SpaceShelfHeader(props: { readonly title: string; readonly first?: boolean }) {
  return (
    <View className={props.first ? "px-[18px] pb-1.5 pt-1" : "px-[18px] pb-1.5 pt-4"}>
      <Text className="text-[12px] font-t3-medium text-foreground-tertiary">{props.title}</Text>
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
  const [refreshing, setRefreshing] = useState(false);

  const bottomPadding = Math.max(workspace?.bottomClearance ?? 0, insets.bottom + 84);

  const handleRefresh = () => {
    setRefreshing(true);
    space.refresh();
    setTimeout(() => setRefreshing(false), 350);
  };

  const openRoom = (channelId: string) => {
    if (!space.environmentId) return;
    selectDetail({
      name: "SpaceRoom",
      params: { environmentId: String(space.environmentId), channelId },
    });
  };

  const shelves = space.snapshot ? deriveSpaceRooms(space.snapshot, query) : null;
  const hasRooms = shelves !== null && (shelves.active.length > 0 || shelves.all.length > 0);

  return (
    <ScreenContent surface="screen">
      <NativeScrollView
        className="flex-1 bg-screen"
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "never" : undefined}
        contentContainerStyle={{
          paddingTop: topInset + 4,
          paddingBottom: bottomPadding,
          flexGrow: 1,
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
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
        ) : !hasRooms ? (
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
            {shelves.active.length > 0 ? (
              <View>
                <SpaceShelfHeader title={gt`Active`} first />
                {shelves.active.map((room, index) => (
                  <SpaceRoomRow
                    key={room.id}
                    room={room}
                    showSeparator={index > 0}
                    onPress={() => openRoom(room.id)}
                  />
                ))}
              </View>
            ) : null}

            {shelves.all.length > 0 ? (
              <View>
                <SpaceShelfHeader title={gt`All`} first={shelves.active.length === 0} />
                {shelves.all.map((room, index) => (
                  <SpaceRoomRow
                    key={room.id}
                    room={room}
                    showSeparator={index > 0}
                    onPress={() => openRoom(room.id)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        )}
      </NativeScrollView>
    </ScreenContent>
  );
}
