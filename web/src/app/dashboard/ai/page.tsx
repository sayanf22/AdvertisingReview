import type { Metadata } from "next";
import { AiBuilder } from "@/components/editor/ai-builder";

export const metadata: Metadata = { title: "AI builder" };

export default function AiBuilderPage() {
  return <AiBuilder />;
}
