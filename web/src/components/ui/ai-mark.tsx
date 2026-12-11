import { cn } from "@/lib/cn";

/** Plain outlined "AI" badge, used instead of sparkle icons. Inherits the text colour. */
export function AiMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid h-[1.3em] min-w-[1.75em] shrink-0 place-items-center rounded-[0.4em] border-[1.5px] border-current px-[0.2em] text-[0.72em] leading-none font-extrabold tracking-tight",
        className,
      )}
    >
      AI
    </span>
  );
}
