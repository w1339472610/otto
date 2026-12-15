import {
  NAVIGATION_ENTRY_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { PuzzleIcon } from "lucide-react";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function SidebarNavigationSettings() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const setting = useSearchableSetting();
  const [hidden, setHidden] = useHiddenNavigationEntries();
  return (
    <SettingsRow
      {...setting("navigation-entries")}
      devicePreference
      description={
        <T>
          Choose which links appear in the sidebar. Settings always stays visible. Saved on this
          device.
        </T>
      }
      resetAction={
        hidden.length > 0 ? (
          <SettingResetButton
            ariaLabel={gt`Show all navigation entries`}
            onClick={() => setHidden([])}
          />
        ) : null
      }
      control={
        <div className="flex w-44 flex-col gap-3">
          {OPTIONAL_NAVIGATION_ENTRIES.map((entry) => (
            <label key={entry} className="flex items-center justify-between gap-4 text-sm">
              {m(NAVIGATION_ENTRY_LABELS[entry])}
              <Switch
                aria-label={gt`Show ${{ entry: m(NAVIGATION_ENTRY_LABELS[entry]) }} in navigation`}
                checked={!hidden.includes(entry)}
                onCheckedChange={(checked) =>
                  setHidden((current) =>
                    checked ? current.filter((value) => value !== entry) : [...current, entry],
                  )
                }
              />
            </label>
          ))}
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void navigate({ to: "/settings/plugins", replace: true })}
          >
            <PuzzleIcon className="size-3.5" />
            <span>
              <T>Manage plugins</T>
            </span>
          </Button>
        </div>
      }
    />
  );
}
