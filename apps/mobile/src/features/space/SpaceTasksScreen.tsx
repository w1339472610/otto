import { StackActions, useNavigation } from "@react-navigation/native";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { useEffectEvent, useRef, useState } from "react";
import { Platform, Pressable, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { BotFaceIcon } from "./BotFaceIcon";
import { deriveSpaceTasks, formatSpaceRelativeTime, type SpaceTaskItem } from "./spaceModel";
import { useBotSpace } from "./useBotSpace";

type TasksFilter = "all" | "needs_you" | "in_progress" | "settled";

const TASKS_FILTERS: TasksFilter[] = ["all", "needs_you", "in_progress", "settled"];

function FilterPill(props: {
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      className={
        props.active
          ? "flex-row items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-3.5 py-2 active:opacity-80"
          : "flex-row items-center gap-1.5 rounded-full border border-border bg-grouped-card px-3.5 py-2 active:opacity-80"
      }
    >
      <Text
        className={
          props.active
            ? "text-[13px] font-t3-semibold text-primary"
            : "text-[13px] font-t3-medium text-foreground-muted"
        }
      >
        {props.label}
      </Text>
      <Text
        className={
          props.active
            ? "text-[12px] font-t3-semibold text-primary"
            : "text-[12px] text-foreground-tertiary"
        }
      >
        {props.count}
      </Text>
    </Pressable>
  );
}

function SpaceTaskCard(props: {
  readonly item: SpaceTaskItem;
  readonly onOpenRoom: () => void;
  readonly onOpenThread?: () => void;
  readonly onAnswerChoice?: (answer: string) => void;
  readonly onArchive: (archived: boolean) => void;
  readonly cardWidth: number;
  readonly screenBackgroundColor: string;
}) {
  const gt = useGT();
  const closeRef = useRef<() => void>(() => {});
  const { item } = props;
  const timeLabel = formatSpaceRelativeTime(item.updatedAtMs);
  const progressRatio =
    item.stepIndex !== null && item.stepTotal && item.stepTotal > 0
      ? Math.max(0.08, Math.min(1, item.stepIndex / item.stepTotal))
      : item.status === "done"
        ? 1
        : 0.35;

  const menuActions: MenuAction[] = [
    { id: "open_conversation", title: gt`Open conversation`, image: "bubble.left" },
    ...(item.threadId
      ? [{ id: "view_thread", title: gt`View thread`, image: "arrow.right" } satisfies MenuAction]
      : []),
  ];

  const primaryAction =
    item.taskId !== null
      ? {
          accessibilityLabel: item.archived ? gt`Restore task` : gt`Settle task`,
          icon: item.archived ? ("arrow.uturn.backward" as const) : ("checkmark" as const),
          label: item.archived ? gt`Restore` : gt`Settle`,
          onPress: () => props.onArchive(!item.archived),
        }
      : {
          accessibilityLabel: gt`Open conversation`,
          icon: "bubble.left" as const,
          label: gt`Open`,
          onPress: props.onOpenRoom,
        };

  const secondaryAction =
    item.taskId !== null
      ? {
          accessibilityLabel: gt`More`,
          icon: "ellipsis.circle" as const,
          label: gt`More`,
          onPress: () => {},
          menu: {
            actions: menuActions,
            onPressAction: (event: { nativeEvent: { event: string } }) => {
              closeRef.current();
              if (event.nativeEvent.event === "open_conversation") props.onOpenRoom();
              if (event.nativeEvent.event === "view_thread") props.onOpenThread?.();
            },
          },
        }
      : item.threadId
        ? {
            accessibilityLabel: gt`View thread`,
            icon: "arrow.right" as const,
            label: gt`Thread`,
            onPress: () => props.onOpenThread?.(),
          }
        : null;

  return (
    <ThreadSwipeable
      threadKey={item.id}
      resetKey={`${item.id}:${item.archived}`}
      backgroundColor={props.screenBackgroundColor}
      containerStyle={{ borderRadius: 18, overflow: "hidden" }}
      fullSwipeAction="primary"
      fullSwipeWidth={props.cardWidth}
      enableTrackpadSwipe
      onDelete={() => {}}
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
      threadTitle={item.title}
    >
      {(close) => {
        closeRef.current = close;
        return (
          <Pressable
            accessibilityRole="button"
            onPress={props.onOpenRoom}
            className="gap-2.5 rounded-[18px] border border-border bg-grouped-card px-4 py-3.5 active:opacity-80"
          >
            <View className="flex-row items-center gap-2.5">
              <BotFaceIcon
                seed={item.doerId}
                shape={item.doerShape}
                color={item.doerColor}
                eyes={item.doerEyes}
                size={30}
              />
              <View className="min-w-0 flex-1">
                <Text
                  className="text-[12px] font-t3-medium text-foreground-muted"
                  numberOfLines={1}
                >
                  {item.routeLabel} · {item.roomTitle}
                </Text>
                <Text className="text-[15px] font-t3-semibold text-foreground" numberOfLines={2}>
                  {item.title}
                </Text>
              </View>
              {timeLabel ? (
                <Text className="text-[11.5px] text-foreground-tertiary">{timeLabel}</Text>
              ) : null}
            </View>

            {item.detail ? (
              <Text className="text-[13px] leading-[19px] text-foreground-muted" numberOfLines={2}>
                {item.detail}
              </Text>
            ) : null}

            {item.status === "running" ? (
              <View className="gap-1">
                <View className="h-[3px] overflow-hidden rounded-full bg-border">
                  <View
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.round(progressRatio * 100)}%` }}
                  />
                </View>
                {item.stepIndex !== null && item.stepTotal !== null ? (
                  <Text className="text-[11.5px] text-foreground-tertiary">
                    {item.stepIndex}/{item.stepTotal}
                    {item.stepLabel ? ` · ${item.stepLabel}` : ""}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {item.choice && item.choice.answer === undefined && props.onAnswerChoice ? (
              <View className="flex-row flex-wrap gap-2 pt-0.5">
                {item.choice.options.map((option, index) => {
                  const answerValue = option.value ?? option.label;
                  const prominent = option.recommended === true || index === 0;
                  return (
                    <Pressable
                      key={option.value ?? option.label}
                      accessibilityRole="button"
                      onPress={(event) => {
                        event.stopPropagation();
                        props.onAnswerChoice?.(answerValue);
                      }}
                      className={
                        prominent
                          ? "rounded-full border border-primary/30 bg-primary/15 px-3.5 py-2 active:opacity-75"
                          : "rounded-full border border-border bg-screen px-3.5 py-2 active:opacity-75"
                      }
                    >
                      <Text
                        className={
                          prominent
                            ? "text-[13px] font-t3-semibold text-primary"
                            : "text-[13px] font-t3-medium text-foreground"
                        }
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View className="flex-row items-center justify-between pt-0.5">
              <View className="flex-row items-center gap-1.5">
                <View
                  className={
                    item.archived
                      ? "h-2 w-2 rounded-full bg-foreground-tertiary"
                      : item.status === "running"
                        ? "h-2 w-2 rounded-full bg-primary"
                        : item.status === "failed"
                          ? "h-2 w-2 rounded-full bg-danger-foreground"
                          : "h-2 w-2 rounded-full bg-warning-foreground"
                  }
                />
                <Text className="text-[12px] font-t3-medium text-foreground-muted">
                  {item.archived
                    ? gt`Settled`
                    : item.status === "running"
                      ? gt`In progress`
                      : item.status === "failed"
                        ? gt`Failed`
                        : item.status === "queued"
                          ? gt`Queued`
                          : item.status === "waiting_dependency"
                            ? gt`Waiting for dependencies`
                            : item.status === "stopped"
                              ? gt`Stopped`
                              : item.status === "done"
                                ? gt`Ready to review`
                                : gt`Needs you`}
                </Text>
              </View>

              {props.onOpenThread ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={(event) => {
                    event.stopPropagation();
                    props.onOpenThread?.();
                  }}
                  className="rounded-full bg-primary/12 px-3 py-1 active:opacity-70"
                >
                  <Text className="text-[12px] font-t3-semibold text-primary">
                    {gt`View thread ›`}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    </ThreadSwipeable>
  );
}

export function SpaceTasksScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const topInset = useContentTopInset();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  const selectDetail = useSelectWorkspaceDetail();
  const query = useWorkspaceTabsSelector((state) => state.tabs.tasks.query) ?? "";
  const space = useBotSpace();
  const { colors } = useControlTheme();
  const [filter, setFilter] = useState<TasksFilter>("all");
  const [settledToggle, setSettledToggle] = useState<boolean | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const bottomPadding = Math.max(workspace?.bottomClearance ?? 0, insets.bottom + 84);
  const groups = space.snapshot ? deriveSpaceTasks(space.snapshot, query) : null;
  const activeCount = (groups?.needsYou.length ?? 0) + (groups?.inProgress.length ?? 0);
  const settledCount = groups?.settled.length ?? 0;
  const settledExpanded = settledToggle ?? activeCount === 0;

  const visibleFilters = settledCount > 0 ? TASKS_FILTERS : TASKS_FILTERS.slice(0, 3);
  const switchFilterBySwipe = useEffectEvent((offset: number) => {
    const next = visibleFilters[visibleFilters.indexOf(filter) + offset];
    if (next !== undefined) setFilter(next);
  });
  const [filterSwipeGesture] = useState(() =>
    Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-12, 12])
      .runOnJS(true)
      .onEnd((event) => {
        if (
          Math.abs(event.translationX) < 64 ||
          Math.abs(event.translationY) >= Math.abs(event.translationX)
        )
          return;
        switchFilterBySwipe(event.translationX < 0 ? 1 : -1);
      }),
  );

  const openRoom = (channelId: string) => {
    if (!space.environmentId) return;
    selectDetail({
      name: "SpaceRoom",
      params: { environmentId: String(space.environmentId), channelId },
    });
  };

  const openThread = (threadId: string) => {
    if (!space.environmentId) return;
    navigation.dispatch(
      StackActions.push("Thread", { environmentId: String(space.environmentId), threadId }),
    );
  };

  const archiveTask = async (taskId: string, archived: boolean) => {
    setActionError(null);
    const err = await space.command({ type: "archiveTask", taskId, archived });
    if (err !== null) setActionError(err);
  };

  const answerChoice = async (channelId: string, seq: number, answer: string) => {
    setActionError(null);
    const err = await space.command({ type: "answerCard", channelId, seq, answer });
    if (err !== null) setActionError(err);
  };

  const showNeedsYou =
    (filter === "all" || filter === "needs_you") && (groups?.needsYou.length ?? 0) > 0;
  const showInProgress =
    (filter === "all" || filter === "in_progress") && (groups?.inProgress.length ?? 0) > 0;
  const showSettled =
    (filter === "all" || filter === "settled") && (groups?.settled.length ?? 0) > 0;
  const isEmpty = !showNeedsYou && !showInProgress && !showSettled;

  return (
    <>
      <AppBar
        title={gt`Tasks`}
        search={{
          value: query,
          onChangeText: (value) =>
            workspace?.dispatch({ type: "query", tab: "tasks", query: value }),
          placeholder: gt`Search tasks`,
          active: true,
          mode: "inline",
        }}
      />
      <ScreenContent surface="screen">
        <GestureDetector gesture={filterSwipeGesture}>
          <NativeScrollView
            className="flex-1 bg-screen"
            contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "never" : undefined}
            contentContainerStyle={{
              paddingTop: topInset + 6,
              paddingBottom: bottomPadding,
              paddingHorizontal: 16,
              gap: 14,
              flexGrow: 1,
            }}
            refreshControl={
              <RefreshControl
                refreshing={space.isPending && space.snapshot !== null}
                onRefresh={space.refresh}
              />
            }
            onScroll={(event) => {
              workspace?.recordScrollOffset("tasks", event.nativeEvent.contentOffset.y);
            }}
            scrollEventThrottle={16}
          >
            {actionError || space.error ? (
              <ErrorBanner message={actionError ?? space.error ?? ""} />
            ) : null}

            {space.environmentId === null ? (
              <View className="flex-1 justify-center px-6">
                <EmptyState
                  title={gt`No Trima server connected`}
                  detail={gt`Pair with your Mac or desktop Trima server to view assistant tasks.`}
                  variant="plain"
                />
              </View>
            ) : space.snapshot === null && space.isPending ? (
              <View className="flex-1 items-center justify-center py-12">
                <AppActivityIndicator />
              </View>
            ) : (
              <>
                <View className="flex-row flex-wrap gap-2">
                  <FilterPill
                    label={gt`All`}
                    count={activeCount + settledCount}
                    active={filter === "all"}
                    onPress={() => setFilter("all")}
                  />
                  <FilterPill
                    label={gt`Needs you`}
                    count={groups?.needsYou.length ?? 0}
                    active={filter === "needs_you"}
                    onPress={() => setFilter("needs_you")}
                  />
                  <FilterPill
                    label={gt`In progress`}
                    count={groups?.inProgress.length ?? 0}
                    active={filter === "in_progress"}
                    onPress={() => setFilter("in_progress")}
                  />
                  {settledCount > 0 ? (
                    <FilterPill
                      label={gt`Settled`}
                      count={settledCount}
                      active={filter === "settled"}
                      onPress={() => setFilter("settled")}
                    />
                  ) : null}
                </View>

                {isEmpty ? (
                  <View className="flex-1 justify-center px-6 py-12">
                    <EmptyState
                      title={query.trim() ? gt`No matching tasks` : gt`All caught up`}
                      detail={
                        query.trim()
                          ? gt`Try another keyword.`
                          : gt`Assistant tasks and approvals will show up here.`
                      }
                      variant="plain"
                    />
                  </View>
                ) : (
                  <View className="gap-5">
                    {showNeedsYou ? (
                      <View className="gap-2.5">
                        <Text className="px-1 text-[12px] font-t3-semibold text-foreground-tertiary">
                          {gt`Needs you`}
                        </Text>
                        {groups!.needsYou.map((item) => (
                          <SpaceTaskCard
                            key={item.id}
                            item={item}
                            onOpenRoom={() => openRoom(item.channelId)}
                            {...(item.threadId
                              ? { onOpenThread: () => openThread(item.threadId!) }
                              : {})}
                            {...(item.choice && item.seq !== null
                              ? {
                                  onAnswerChoice: (answer: string) =>
                                    void answerChoice(item.channelId, item.seq!, answer),
                                }
                              : {})}
                            onArchive={(archived: boolean) =>
                              void archiveTask(item.taskId!, archived)
                            }
                            cardWidth={windowWidth - 32}
                            screenBackgroundColor={colors["--color-screen"]}
                          />
                        ))}
                      </View>
                    ) : null}

                    {showInProgress ? (
                      <View className="gap-2.5">
                        <Text className="px-1 text-[12px] font-t3-semibold text-foreground-tertiary">
                          {gt`In progress`}
                        </Text>
                        {groups!.inProgress.map((item) => (
                          <SpaceTaskCard
                            key={item.id}
                            item={item}
                            onOpenRoom={() => openRoom(item.channelId)}
                            {...(item.threadId
                              ? { onOpenThread: () => openThread(item.threadId!) }
                              : {})}
                            onArchive={(archived: boolean) =>
                              void archiveTask(item.taskId!, archived)
                            }
                            cardWidth={windowWidth - 32}
                            screenBackgroundColor={colors["--color-screen"]}
                          />
                        ))}
                      </View>
                    ) : null}

                    {showSettled ? (
                      <View className="gap-2.5">
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setSettledToggle(!settledExpanded)}
                          className="flex-row items-center justify-between px-1 py-1 active:opacity-70"
                        >
                          <Text className="text-[12px] font-t3-semibold text-foreground-tertiary">
                            {gt`Settled`} ({settledCount})
                          </Text>
                          <SymbolView
                            name={settledExpanded ? "chevron.up" : "chevron.down"}
                            size={13}
                            tintColor={colors["--color-foreground-tertiary"]}
                          />
                        </Pressable>
                        {settledExpanded
                          ? groups!.settled.map((item) => (
                              <SpaceTaskCard
                                key={item.id}
                                item={item}
                                onOpenRoom={() => openRoom(item.channelId)}
                                {...(item.threadId
                                  ? { onOpenThread: () => openThread(item.threadId!) }
                                  : {})}
                                onArchive={(archived: boolean) =>
                                  void archiveTask(item.taskId!, archived)
                                }
                                cardWidth={windowWidth - 32}
                                screenBackgroundColor={colors["--color-screen"]}
                              />
                            ))
                          : null}
                      </View>
                    ) : null}
                  </View>
                )}
              </>
            )}
          </NativeScrollView>
        </GestureDetector>
      </ScreenContent>
    </>
  );
}
