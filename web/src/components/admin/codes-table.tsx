"use client";
import { Search } from "lucide-react";
import { useState } from "react";
import { inputClass } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { useDebounced } from "@/lib/owner-api";
import { PageHead } from "./admin-shell";
import { CardBoard, ViewToggle, type CardView } from "./card-board";

/** Every QR across all batches, filtered and paged on the server (GET /api/owner/codes). */
export function CodesTable() {
  const [q, setQ] = useState("");
  const needle = useDebounced(q);
  const [view, setView] = useState<CardView>("list");
  return (
    <>
      <PageHead title="Codes" line="Every card across all batches. A set-up card shows its business or person and the account's email." />
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-slate" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search email, phone, name, ID or batch" aria-label="Search codes" className={cn(inputClass, "pl-11")} />
        </div>
        <ViewToggle view={view} onChange={setView} />
      </div>
      <CardBoard q={needle} view={view} />
    </>
  );
}
