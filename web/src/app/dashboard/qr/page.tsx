import type { Metadata } from "next";
import { MyQr } from "@/components/dashboard/my-qr";

export const metadata: Metadata = { title: "My QR" };

export default function MyQrPage() {
  return <MyQr />;
}
