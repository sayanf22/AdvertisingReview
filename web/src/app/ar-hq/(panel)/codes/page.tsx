import type { Metadata } from "next";
import { CodesTable } from "@/components/admin/codes-table";

export const metadata: Metadata = { title: "Codes" };

export default function CodesPage() {
  return <CodesTable />;
}
