"use client";
import { CirclePlay } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import type { GuideStep } from "@/lib/guide/types";
import { PlayerDialog } from "./player-dialog";

/** "Watch how it works": opens the demo over the page, starting at `from` (a step key). */
export function WatchButton({
  steps,
  label = "Watch how it works",
  title = "How to set up your card",
  from,
  variant = "secondary",
}: {
  steps: GuideStep[];
  label?: string;
  title?: string;
  from?: string;
  variant?: "secondary" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  if (!steps.length) return null;
  return (
    <>
      <Button variant={variant} size="lg" className="w-full" onClick={() => setOpen(true)}>
        <CirclePlay className="size-5" /> {label}
      </Button>
      {open && <PlayerDialog title={title} steps={steps} start={Math.max(0, steps.findIndex((s) => s.key === from))} onClose={close} />}
    </>
  );
}
