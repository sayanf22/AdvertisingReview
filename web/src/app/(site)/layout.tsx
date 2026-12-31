import { Suspense } from "react";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { SmoothScroll } from "@/components/site/smooth-scroll";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <SmoothScroll>
      {/* Separate hydration units (see app/(site)/page.tsx). */}
      <Suspense>
        <SiteHeader />
      </Suspense>
      <main className="flex-1">{children}</main>
      <Suspense>
        <SiteFooter />
      </Suspense>
    </SmoothScroll>
  );
}
