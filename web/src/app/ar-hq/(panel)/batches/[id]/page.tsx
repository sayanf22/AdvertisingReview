import type { Metadata } from "next";
import { Suspense } from "react";
import { BatchDetail } from "@/components/admin/batch-detail";

export const metadata: Metadata = { title: "Batch" };

/** The batch (by its uuid) is loaded from /api/owner/batches/{id}; unknown ids show "Batch not found". */
export default function BatchPage({ params }: PageProps<"/ar-hq/batches/[id]">) {
  return (
    <Suspense fallback={<BatchSkeleton />}>
      <BatchById params={params} />
    </Suspense>
  );
}

async function BatchById({ params }: { params: PageProps<"/ar-hq/batches/[id]">["params"] }) {
  const { id } = await params;
  return <BatchDetail id={id} />;
}

function BatchSkeleton() {
  return (
    <div className="animate-pulse">
      <span className="block h-4 w-20 rounded-full bg-cloud" />
      <span className="mt-6 block h-9 w-64 rounded-full bg-cloud" />
      <div className="mt-10 grid grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-24 rounded-3xl bg-paper" />
        ))}
      </div>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, i) => (
          <span key={i} className="aspect-[0.8] rounded-3xl bg-paper" />
        ))}
      </div>
    </div>
  );
}
