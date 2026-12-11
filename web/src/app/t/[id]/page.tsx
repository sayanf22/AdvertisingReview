import type { Metadata } from "next";
import { ScanScreen } from "@/components/flow/scan-screen";
import { allCodes } from "@/lib/codes";

export const metadata: Metadata = { title: "Tap", robots: { index: false } };

/** NFC tags are written with /t/{id} so taps are counted separately from QR scans. */
export const instant = false;

export function generateStaticParams() {
  return allCodes.map((c) => ({ id: c.id }));
}

export default async function NfcTapPage({ params }: PageProps<"/t/[id]">) {
  const { id } = await params;
  return <ScanScreen id={id} medium="nfc" />;
}
