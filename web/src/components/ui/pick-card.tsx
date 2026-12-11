"use client";

import { cn } from "@/lib/cn";

/**
 * Selectable card that can contain live previews (which have their own links and buttons,
 * so a native <button> wrapper would be invalid HTML).
 */
export function PickCard({
  selected,
  onPick,
  className,
  children,
  label,
}: {
  selected: boolean;
  onPick: () => void;
  className?: string;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={label}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick();
        }
      }}
      className={cn(
        "cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 [&_*]:pointer-events-none",
        className,
      )}
    >
      {children}
    </div>
  );
}
