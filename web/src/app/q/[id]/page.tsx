import type { Metadata } from "next";
import { ScanScreen } from "@/components/flow/scan-screen";
import { allCodes } from "@/lib/codes";

export const metadata: Metadata = { title: "Scan", robots: { index: false } };

/** Opened by scanning, not by in-app links: block so redirects and 404s keep real status codes. */
export const instant = false;

export function generateStaticParams() {
  return allCodes.map((c) => ({ id: c.id }));
}

export default async function QrScanPage({ params }: PageProps<"/q/[id]">) {
  const { id } = await params;
  return <ScanScreen id={id} medium="qr" />;
}
