import { Dialog } from "@base-ui/react/dialog";
import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { resolveSelectableModel } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ListFilterIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { providerModelKey, sortProviderModelItems } from "~/modelOrdering";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "~/providerInstances";
import { hasRuntimeModelCatalog } from "~/providerModels";
import { useSheetDragToDismiss } from "./useSheetDragToDismiss";
import { resolveModelPickerSelectedModel } from "../chat/ModelPickerContent";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getProviderStatusMessage, hasProviderSetup } from "../chat/ProviderStatusBanner";
import { modelPickerModelKey } from "../chat/modelPickerKeys";
import { getDisplayModelName, type ModelEsque } from "../chat/providerIconUtils";
import { Badge } from "../ui/badge";

type MobileModelItem = {
  readonly slug: string;
  readonly name: string;
  readonly shortName?: string;
  readonly subProvider?: string;
  readonly badge?: "new";
  readonly isDefault?: boolean;
  readonly isLegacy?: boolean;
  readonly isUnavailable?: boolean;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly instanceDisplayName: string;
  readonly instanceAccentColor?: string;
  readonly acpRegistryAgentId?: string;
  readonly acpRegistryIconUrl?: string;
  readonly continuationGroupKey?: string;
};

function shouldIncludeOption(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (isProviderInstancePickerReady(input.entry)) return true;
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModel &&
    input.option.isUnavailable === true
  );
}

function shouldOfferSetup(
  entry: ProviderInstanceEntry,
  options: ReadonlyArray<ModelEsque>,
): boolean {
  return (
    entry.enabled &&
    entry.status !== "disabled" &&
    hasProviderSetup(entry.snapshot) &&
    (!isProviderInstancePickerReady(entry) ||
      !entry.installed ||
      entry.snapshot.auth.status === "unauthenticated" ||
      !options.some((option) => !option.isUnavailable))
  );
}

function MobileModelRow(props: {
  readonly item: MobileModelItem;
  readonly showProviderIcon: boolean;
  readonly showInstanceBadge: boolean;
  readonly isSelected: boolean;
  readonly isFavorite: boolean;
  readonly disabledReason: string | null;
  readonly onSelect: () => void;
  readonly onToggleFavorite: () => void;
}) {
  const gt = useGT();
  const displayName = getDisplayModelName({
    slug: props.item.slug,
    name: props.item.name,
    subProvider: props.item.subProvider,
  });
  const isDisabled = props.disabledReason !== null;

  return (
    <div
      className={cn(
        "flex min-h-13 items-center gap-2 pr-2 pl-4 transition-colors",
        props.isSelected && "mobile-model-row-selected",
        isDisabled && "opacity-50",
      )}
    >
      <button
        type="button"
        role="option"
        aria-selected={props.isSelected}
        disabled={isDisabled}
        onClick={props.onSelect}
        className="flex min-h-13 min-w-0 flex-1 items-center gap-3 py-2.5 text-left active:opacity-75 disabled:cursor-not-allowed"
      >
        {props.showProviderIcon ? (
          <ProviderInstanceIcon
            driverKind={props.item.driverKind}
            displayName={props.item.instanceDisplayName}
            accentColor={props.item.instanceAccentColor}
            acpRegistryAgentId={props.item.acpRegistryAgentId}
            acpRegistryIconUrl={props.item.acpRegistryIconUrl}
            showBadge={props.showInstanceBadge}
            className="size-5 shrink-0"
            iconClassName="size-5"
            indicatorBackground="var(--popover)"
            badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
          />
        ) : null}
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "min-w-0 truncate text-base leading-snug",
              props.isSelected ? "font-semibold text-primary" : "font-normal text-foreground",
            )}
          >
            {displayName}
            {props.item.subProvider ? (
              <span className="font-normal text-muted-foreground">
                {" · "}
                {props.item.subProvider}
              </span>
            ) : null}
          </span>
          {props.item.isDefault ? (
            <span className="shrink-0 rounded-md bg-foreground/8 px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              {gt({ context: "marks the default option" })`Default`}
            </span>
          ) : null}
          {props.item.badge === "new" ? (
            <span className="shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wide text-primary">
              {gt({ context: "badge on a newly added model" })`New`}
            </span>
          ) : null}
          {props.item.isUnavailable ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </span>
        {props.isSelected ? (
          <CheckIcon
            className="size-4 shrink-0 text-primary"
            strokeWidth={2.4}
            aria-hidden="true"
          />
        ) : null}
      </button>

      <button
        type="button"
        disabled={isDisabled}
        aria-label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
        aria-pressed={props.isFavorite}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggleFavorite();
        }}
        className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-transform active:scale-90 disabled:pointer-events-none"
      >
        <StarIcon
          className={cn(
            "size-5 transition-colors",
            props.isFavorite ? "fill-warning text-warning" : "text-muted-foreground/55",
          )}
          strokeWidth={1.75}
        />
      </button>
    </div>
  );
}

export function MobileModelPickerSheet(props: {
  readonly open: boolean;
  readonly isComposerOwned?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId | null;
  readonly activeInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  readonly onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey?: string | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  readonly getModelDisabledReason?: (
    instanceId: ProviderInstanceId,
    model: string,
  ) => string | null;
  readonly onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  readonly effortColumn?: ReactNode;
  readonly footer?: ReactNode;
  readonly listFooter?: ReactNode;
  readonly triggerDetail?: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const toggleFavorite = useToggleEnvironmentModelFavorite(props.environmentId);

  const [searchQuery, setSearchQuery] = useState("");
  const [favoritesExpanded, setFavoritesExpanded] = useState(true);
  const [optionsExpanded, setOptionsExpanded] = useState(false);
  const [collapsedProviders, setCollapsedProviders] = useState<ReadonlySet<ProviderInstanceId>>(
    () => new Set(),
  );
  const [expandedLegacyProviders, setExpandedLegacyProviders] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [providerFilter, setProviderFilter] = useState<ProviderInstanceId | null>(null);
  const [showLegacyAll, setShowLegacyAll] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [initialSelection, setInitialSelection] = useState<{
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  } | null>(null);
  const [wasOpen, setWasOpen] = useState(props.open);
  const drag = useSheetDragToDismiss(() => props.onOpenChange(false));

  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) {
      setInitialSelection({ instanceId: props.activeInstanceId, model: props.model });
      setSearchQuery("");
      setFilterMenuOpen(false);
      setOptionsExpanded(false);
    }
  }

  const docked = props.effortColumn !== undefined || props.footer !== undefined;
  const isSearching = searchQuery.trim().length > 0;
  const hasCustomFilter = favoritesOnly || providerFilter !== null || showLegacyAll;

  const entryByInstanceId = new Map(
    props.instanceEntries.map((entry) => [entry.instanceId, entry] as const),
  );
  const activeEntry = entryByInstanceId.get(props.activeInstanceId);
  const activeModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: props.model,
    options: props.modelOptionsByInstance.get(props.activeInstanceId) ?? [],
  });
  const activeModelSlug =
    activeModel?.slug ?? (props.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : props.model);
  const activeModelKey = activeModelSlug
    ? modelPickerModelKey(props.activeInstanceId, activeModelSlug)
    : null;
  const selectedModelKeys = props.selectedModels?.map((selection) => {
    const entry = entryByInstanceId.get(selection.instanceId);
    const resolved = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return modelPickerModelKey(selection.instanceId, resolved?.slug ?? selection.model);
  });
  const selectedModelKeySet = new Set(
    selectedModelKeys ?? (activeModelKey ? [activeModelKey] : []),
  );
  const favoritesSet = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));
  const badgedInstanceIds = new Set(
    props.instanceEntries
      .filter((entry) => shouldShowInstanceBadge(entry, props.instanceEntries))
      .map((entry) => entry.instanceId),
  );

  const matchesLockedProvider = (
    entry: Pick<ProviderInstanceEntry, "driverKind" | "continuationGroupKey">,
  ): boolean => {
    if (props.lockedProvider === null) return true;
    if (entry.driverKind !== props.lockedProvider) return false;
    if (!props.lockedContinuationGroupKey) return true;
    return entry.continuationGroupKey === props.lockedContinuationGroupKey;
  };

  const visibleEntries = props.instanceEntries.filter(
    (entry) => isProviderInstancePickerVisible(entry) && matchesLockedProvider(entry),
  );

  const flatModels: MobileModelItem[] = [];
  const seenKeys = new Set<string>();
  for (const entry of visibleEntries) {
    const options = props.modelOptionsByInstance.get(entry.instanceId) ?? [];
    for (const option of options) {
      const key = modelPickerModelKey(entry.instanceId, option.slug);
      if (
        seenKeys.has(key) ||
        !shouldIncludeOption({
          entry,
          option,
          activeInstanceId: props.activeInstanceId,
          activeModel: activeModelSlug,
        })
      ) {
        continue;
      }
      seenKeys.add(key);
      flatModels.push({
        slug: option.slug,
        name: option.name,
        ...(option.shortName ? { shortName: option.shortName } : {}),
        ...(option.subProvider ? { subProvider: option.subProvider } : {}),
        ...(option.badge ? { badge: option.badge } : {}),
        ...(option.isDefault ? { isDefault: true } : {}),
        ...(option.isLegacy ? { isLegacy: true } : {}),
        ...(option.isUnavailable ? { isUnavailable: true } : {}),
        instanceId: entry.instanceId,
        driverKind: entry.driverKind,
        instanceDisplayName: entry.displayName,
        ...(entry.accentColor ? { instanceAccentColor: entry.accentColor } : {}),
        ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
        ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
        ...(entry.continuationGroupKey ? { continuationGroupKey: entry.continuationGroupKey } : {}),
      });
    }
  }

  const hasAnyLegacyModels = flatModels.some((model) => model.isLegacy === true);
  const instanceOrder = visibleEntries.map((entry) => entry.instanceId);

  const favoriteModels = sortProviderModelItems(
    flatModels.filter(
      (model) =>
        favoritesSet.has(providerModelKey(model.instanceId, model.slug)) &&
        (providerFilter === null || model.instanceId === providerFilter),
    ),
    {
      favoriteModelKeys: favoritesSet,
      groupFavorites: false,
      instanceOrder,
    },
  );

  const searchResults = isSearching
    ? rankModelPickerSearch(
        flatModels.filter(
          (model) =>
            (!favoritesOnly || favoritesSet.has(providerModelKey(model.instanceId, model.slug))) &&
            (providerFilter === null || model.instanceId === providerFilter),
        ),
        searchQuery,
        (model) => ({
          name: model.name,
          slug: model.slug,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          driverKind: model.driverKind,
          providerDisplayName: model.instanceDisplayName,
          isFavorite: favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
        }),
      )
    : [];

  const providerSections =
    !isSearching && !favoritesOnly
      ? visibleEntries
          .filter((entry) => providerFilter === null || entry.instanceId === providerFilter)
          .map((entry) => {
            const allProviderModels = sortProviderModelItems(
              flatModels.filter((model) => model.instanceId === entry.instanceId),
              {
                favoriteModelKeys: favoritesSet,
                groupFavorites: true,
                instanceOrder: [],
              },
            );
            const currentModels: MobileModelItem[] = [];
            const legacyModels: MobileModelItem[] = [];
            for (const model of allProviderModels) {
              const isLegacy =
                model.isLegacy && !favoritesSet.has(providerModelKey(model.instanceId, model.slug));
              (isLegacy ? legacyModels : currentModels).push(model);
            }
            const needsSetup =
              props.onOpenProviderSetup !== undefined &&
              shouldOfferSetup(entry, props.modelOptionsByInstance.get(entry.instanceId) ?? []);
            return {
              entry,
              currentModels,
              legacyModels,
              needsSetup,
            };
          })
          .filter(
            (section) =>
              section.currentModels.length > 0 ||
              section.legacyModels.length > 0 ||
              section.needsSetup,
          )
      : [];

  const selectModel = (item: MobileModelItem) => {
    if (props.getModelDisabledReason?.(item.instanceId, item.slug)) return;
    const options = props.modelOptionsByInstance.get(item.instanceId);
    if (!options) return;
    const resolvedModel = resolveSelectableModel(item.driverKind, item.slug, options);
    if (!resolvedModel) return;
    props.onInstanceModelChange(item.instanceId, resolvedModel);
    if (!docked) {
      props.onOpenChange(false);
    }
  };

  const handleCancel = () => {
    if (
      docked &&
      initialSelection !== null &&
      (initialSelection.instanceId !== props.activeInstanceId ||
        initialSelection.model !== props.model)
    ) {
      props.onInstanceModelChange(initialSelection.instanceId, initialSelection.model);
    }
    props.onOpenChange(false);
  };

  const toggleProviderCollapsed = (instanceId: ProviderInstanceId) => {
    setCollapsedProviders((current) => {
      const next = new Set(current);
      if (!next.delete(instanceId)) next.add(instanceId);
      return next;
    });
  };

  const toggleProviderLegacy = (instanceId: ProviderInstanceId) => {
    setExpandedLegacyProviders((current) => {
      const next = new Set(current);
      if (!next.delete(instanceId)) next.add(instanceId);
      return next;
    });
  };

  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-[69] bg-black/30 backdrop-blur-xs transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/55" />
        <Dialog.Viewport className="fixed inset-0 z-[70] flex items-end justify-center">
          <Dialog.Popup
            {...drag.props}
            style={drag.style}
            data-mobile-model-picker-sheet=""
            data-chat-composer-floating-layer={props.isComposerOwned ? "true" : undefined}
            className="mobile-model-sheet relative flex h-[90dvh] max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-4xl text-foreground outline-none transition-transform duration-280 ease-out will-change-transform data-ending-style:translate-y-full data-starting-style:translate-y-full"
          >
            <div
              className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-foreground/20"
              aria-hidden
            />

            {/* Top header: circular × close, centered title, circular ✓ confirm */}
            <header className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2.5 pb-3">
              <button
                type="button"
                aria-label={gt`Cancel`}
                onClick={handleCancel}
                className="mobile-glass-circle flex size-10 shrink-0 items-center justify-center rounded-full text-foreground transition-transform active:scale-95"
              >
                <XIcon className="size-5" strokeWidth={2} />
              </button>

              <Dialog.Title className="min-w-0 flex-1 truncate text-center text-base font-semibold tracking-tight text-foreground">
                {docked ? <T>Thread settings</T> : <T>Select model</T>}
              </Dialog.Title>

              <button
                type="button"
                aria-label={gt({ context: "button that closes the sheet" })`Done`}
                onClick={() => props.onOpenChange(false)}
                className="mobile-confirm-circle flex size-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
              >
                <CheckIcon className="size-5" strokeWidth={2.4} />
              </button>
            </header>

            {/* Scrollable grouped model sections */}
            <div
              role="listbox"
              aria-label={gt`Models`}
              className="mobile-model-sheet-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4"
            >
              {/* Collapsible Reasoning & Permissions card when opened from composer */}
              {docked && !isSearching ? (
                <section className="mb-4">
                  <button
                    type="button"
                    aria-expanded={optionsExpanded}
                    onClick={() => setOptionsExpanded((value) => !value)}
                    className="mobile-subtle-card flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-4 py-2.5 text-left transition-colors active:opacity-80"
                  >
                    <SlidersHorizontalIcon
                      className="size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.9}
                    />
                    <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                      <T>Reasoning & permissions</T>
                    </span>
                    {props.triggerDetail ? (
                      <span className="max-w-36 truncate text-xs text-muted-foreground">
                        {props.triggerDetail}
                      </span>
                    ) : null}
                    {optionsExpanded ? (
                      <ChevronUpIcon className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                  {optionsExpanded ? (
                    <div className="mobile-subtle-card mt-2 overflow-hidden rounded-2xl p-2">
                      {props.effortColumn ? (
                        <div data-model-picker-effort="" className="flex flex-col">
                          {props.effortColumn}
                        </div>
                      ) : null}
                      {props.footer ? (
                        <div className="mt-1 border-t border-border/50 pt-1">{props.footer}</div>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Search results view */}
              {isSearching ? (
                searchResults.length > 0 ? (
                  <div className="mobile-subtle-card overflow-hidden rounded-2xl divide-y divide-border/50">
                    {searchResults.map((item) => {
                      const key = modelPickerModelKey(item.instanceId, item.slug);
                      return (
                        <MobileModelRow
                          key={key}
                          item={item}
                          showProviderIcon
                          showInstanceBadge={badgedInstanceIds.has(item.instanceId)}
                          isSelected={selectedModelKeySet.has(key)}
                          isFavorite={favoritesSet.has(
                            providerModelKey(item.instanceId, item.slug),
                          )}
                          disabledReason={
                            props.getModelDisabledReason?.(item.instanceId, item.slug) ?? null
                          }
                          onSelect={() => selectModel(item)}
                          onToggleFavorite={() => toggleFavorite(item.instanceId, item.slug)}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-16 text-center">
                    <SearchIcon
                      className="mb-3 size-8 text-muted-foreground/45"
                      strokeWidth={1.6}
                    />
                    <p className="text-sm font-medium text-foreground">
                      <T>No models found</T>
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      <T>Try another model name or clear filters.</T>
                    </p>
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-5">
                  {/* Favorites section */}
                  {favoriteModels.length > 0 ? (
                    <section aria-label={gt`Favorites`}>
                      <button
                        type="button"
                        aria-expanded={favoritesExpanded}
                        onClick={() => setFavoritesExpanded((value) => !value)}
                        className="mb-2 flex w-full items-center gap-2 px-1 py-1 text-left"
                      >
                        <StarIcon
                          className="size-4 shrink-0 fill-foreground/80 text-foreground/80"
                          strokeWidth={1.8}
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium text-muted-foreground">
                          <T>Favorites</T>
                        </span>
                        {favoritesExpanded ? (
                          <ChevronUpIcon className="size-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                      {favoritesExpanded ? (
                        <div className="mobile-subtle-card overflow-hidden rounded-2xl divide-y divide-border/50">
                          {favoriteModels.map((item) => {
                            const key = modelPickerModelKey(item.instanceId, item.slug);
                            return (
                              <MobileModelRow
                                key={`fav:${key}`}
                                item={item}
                                showProviderIcon
                                showInstanceBadge={badgedInstanceIds.has(item.instanceId)}
                                isSelected={selectedModelKeySet.has(key)}
                                isFavorite
                                disabledReason={
                                  props.getModelDisabledReason?.(item.instanceId, item.slug) ?? null
                                }
                                onSelect={() => selectModel(item)}
                                onToggleFavorite={() => toggleFavorite(item.instanceId, item.slug)}
                              />
                            );
                          })}
                        </div>
                      ) : null}
                    </section>
                  ) : favoritesOnly ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                      <StarIcon
                        className="mb-3 size-8 text-muted-foreground/45"
                        strokeWidth={1.6}
                      />
                      <p className="text-sm font-medium text-foreground">
                        <T>No favorites yet</T>
                      </p>
                    </div>
                  ) : null}

                  {/* Per-provider grouped cards */}
                  {providerSections.map((section) => {
                    const isCollapsed = collapsedProviders.has(section.entry.instanceId);
                    const legacyExpanded =
                      showLegacyAll || expandedLegacyProviders.has(section.entry.instanceId);
                    const rows = legacyExpanded
                      ? [...section.currentModels, ...section.legacyModels]
                      : section.currentModels;
                    return (
                      <section
                        key={section.entry.instanceId}
                        aria-label={section.entry.displayName}
                      >
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleProviderCollapsed(section.entry.instanceId)}
                          className="mb-2 flex w-full items-center gap-2 px-1 py-1 text-left"
                        >
                          <ProviderInstanceIcon
                            driverKind={section.entry.driverKind}
                            displayName={section.entry.displayName}
                            accentColor={section.entry.accentColor}
                            acpRegistryAgentId={section.entry.acpRegistryAgentId}
                            acpRegistryIconUrl={section.entry.acpRegistryIconUrl}
                            showBadge={badgedInstanceIds.has(section.entry.instanceId)}
                            className="size-4 shrink-0"
                            iconClassName="size-4"
                            indicatorBackground="var(--popover)"
                          />
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">
                            {section.entry.displayName}
                          </span>
                          {isCollapsed ? (
                            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronUpIcon className="size-4 shrink-0 text-muted-foreground" />
                          )}
                        </button>
                        {!isCollapsed ? (
                          <div className="mobile-subtle-card overflow-hidden rounded-2xl divide-y divide-border/50">
                            {rows.map((item) => {
                              const key = modelPickerModelKey(item.instanceId, item.slug);
                              return (
                                <MobileModelRow
                                  key={key}
                                  item={item}
                                  showProviderIcon={false}
                                  showInstanceBadge={badgedInstanceIds.has(item.instanceId)}
                                  isSelected={selectedModelKeySet.has(key)}
                                  isFavorite={favoritesSet.has(
                                    providerModelKey(item.instanceId, item.slug),
                                  )}
                                  disabledReason={
                                    props.getModelDisabledReason?.(item.instanceId, item.slug) ??
                                    null
                                  }
                                  onSelect={() => selectModel(item)}
                                  onToggleFavorite={() =>
                                    toggleFavorite(item.instanceId, item.slug)
                                  }
                                />
                              );
                            })}
                            {section.legacyModels.length > 0 && !showLegacyAll ? (
                              <button
                                type="button"
                                onClick={() => toggleProviderLegacy(section.entry.instanceId)}
                                className="flex min-h-12 w-full items-center justify-between px-4 text-left text-sm font-medium text-muted-foreground active:bg-foreground/5"
                              >
                                <span>
                                  {legacyExpanded
                                    ? gt({
                                        context: "collapses the list of older models",
                                      })`Show less`
                                    : gt({
                                        context: "expands the list of older models",
                                      })`Show more`}
                                </span>
                                <span className="text-xs tabular-nums">
                                  {section.legacyModels.length}
                                </span>
                              </button>
                            ) : null}
                            {section.needsSetup ? (
                              <div className="px-4 py-3 text-xs leading-snug text-muted-foreground">
                                <p>{getProviderStatusMessage(section.entry.snapshot, messages)}</p>
                                <button
                                  type="button"
                                  onClick={() => {
                                    props.onOpenChange(false);
                                    props.onOpenProviderSetup?.(section.entry.instanceId);
                                  }}
                                  className="mt-2 font-medium text-primary"
                                >
                                  {gt`Open provider setup`}
                                </button>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </section>
                    );
                  })}

                  {props.listFooter ? <div className="pt-1">{props.listFooter}</div> : null}
                </div>
              )}
            </div>

            {/* Bottom floating frosted-glass filter + pill search bar */}
            <div className="mobile-sheet-floating-footer pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 px-4 pt-6">
              {filterMenuOpen ? (
                <div className="mobile-bottom-sheet pointer-events-auto rounded-3xl p-3">
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      onClick={() => setFavoritesOnly((value) => !value)}
                      className="flex min-h-11 items-center justify-between rounded-xl px-3 text-left text-sm font-medium text-foreground active:bg-foreground/5"
                    >
                      <span>
                        <T>Favorites only</T>
                      </span>
                      {favoritesOnly ? (
                        <CheckIcon className="size-4 text-primary" strokeWidth={2.4} />
                      ) : null}
                    </button>
                    {hasAnyLegacyModels ? (
                      <button
                        type="button"
                        onClick={() => setShowLegacyAll((value) => !value)}
                        className="flex min-h-11 items-center justify-between rounded-xl px-3 text-left text-sm font-medium text-foreground active:bg-foreground/5"
                      >
                        <span>
                          <T>Show legacy models</T>
                        </span>
                        {showLegacyAll ? (
                          <CheckIcon className="size-4 text-primary" strokeWidth={2.4} />
                        ) : null}
                      </button>
                    ) : null}
                  </div>
                  {visibleEntries.length > 1 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/50 pt-2.5">
                      <button
                        type="button"
                        data-active={providerFilter === null ? "true" : undefined}
                        onClick={() => {
                          setProviderFilter(null);
                          setFilterMenuOpen(false);
                        }}
                        className="mobile-filter-pill inline-flex h-8 items-center rounded-full px-3 text-xs font-medium transition-colors"
                      >
                        <T>All providers</T>
                      </button>
                      {visibleEntries.map((entry) => (
                        <button
                          key={entry.instanceId}
                          type="button"
                          data-active={providerFilter === entry.instanceId ? "true" : undefined}
                          onClick={() => {
                            setProviderFilter(entry.instanceId);
                            setFilterMenuOpen(false);
                          }}
                          className="mobile-filter-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors"
                        >
                          <ProviderInstanceIcon
                            driverKind={entry.driverKind}
                            displayName={entry.displayName}
                            accentColor={entry.accentColor}
                            acpRegistryAgentId={entry.acpRegistryAgentId}
                            acpRegistryIconUrl={entry.acpRegistryIconUrl}
                            className="size-3.5"
                            iconClassName="size-3.5"
                          />
                          <span>{entry.displayName}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="pointer-events-auto flex items-center gap-2.5">
                <button
                  type="button"
                  aria-label={gt`Model filters`}
                  aria-expanded={filterMenuOpen}
                  onClick={() => setFilterMenuOpen((value) => !value)}
                  className={cn(
                    "flex size-12 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95",
                    hasCustomFilter || filterMenuOpen
                      ? "mobile-confirm-circle"
                      : "mobile-glass-circle text-foreground",
                  )}
                >
                  <ListFilterIcon className="size-5" strokeWidth={2} />
                </button>

                <label className="mobile-glass-input flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full px-4">
                  <SearchIcon
                    className="size-4.5 shrink-0 text-muted-foreground"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder={gt`Find a model`}
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
                  />
                  {searchQuery.length > 0 ? (
                    <button
                      type="button"
                      aria-label={gt`Clear search`}
                      onClick={() => setSearchQuery("")}
                      className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-foreground/10"
                    >
                      <XIcon className="size-4" />
                    </button>
                  ) : null}
                </label>
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
