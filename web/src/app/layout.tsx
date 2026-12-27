import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { headers } from "next/headers";
import { MotionProvider } from "@/components/motion-provider";
import { NonceProvider } from "@/components/nonce";
import { brand } from "@/lib/brand";
import "./globals.css";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  style: ["normal"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(brand.url),
  title: {
    default: `${brand.name} – NFC & QR business profiles`,
    template: `%s · ${brand.name}`,
  },
  description: "Animated business profile pages for shopkeepers. One QR, printed once, updated anytime.",
  applicationName: brand.name,
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

/**
 * Reads the per-request CSP nonce from src/proxy.ts. Reading headers() renders every page per request,
 * which a nonce-based CSP needs (a prerendered page would carry no nonce and its scripts would be blocked).
 */
export default async function RootLayout({ children }: LayoutProps<"/">) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${poppins.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <NonceProvider nonce={nonce}>
          <MotionProvider>{children}</MotionProvider>
        </NonceProvider>
      </body>
    </html>
  );
}
