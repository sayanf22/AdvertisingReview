import type { Metadata } from "next";
import { BusinessesList } from "@/components/admin/businesses-list";

export const metadata: Metadata = { title: "Live pages" };

export default function BusinessesPage() {
  return <BusinessesList />;
}
