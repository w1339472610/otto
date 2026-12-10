import { SearchIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "~/lib/utils";

export function SidebarSearchField({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70",
        className,
      )}
      {...props}
    >
      <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
      {children}
    </div>
  );
}
