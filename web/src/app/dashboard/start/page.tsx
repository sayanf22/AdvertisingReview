import type { Metadata } from "next";
import { Onboarding } from "@/components/dashboard/onboarding";

export const metadata: Metadata = { title: "Get started" };

export default function StartPage() {
  return <Onboarding />;
}
