import type { Metadata } from "next";
import { Suspense } from "react";
import { TemplateStudio } from "@/components/site/template-studio";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Templates",
  description: "Sixteen page templates for QR and NFC cards: menus, personal profiles, businesses and Gaadi Hatao car pages. Pick one, then set colours, buttons and motion.",
  path: "/templates",
});

export default function TemplatesPage() {
  return (
    <>
      <section className="wrap pt-10 pb-10 md:pt-16 md:pb-14">
        <p className="eyebrow text-slate">Templates</p>
        <h1 className="mt-4 max-w-3xl text-[2.6rem] leading-[1.02] font-extrabold tracking-[-0.035em] sm:text-6xl xl:text-7xl">
          Sixteen templates. Your colours.
        </h1>
        <p className="mt-5 max-w-lg text-base text-graphite md:text-lg">Four page types, four designs each. Then set colours, buttons and motion.</p>
      </section>
      <div className="pb-20 md:pb-28">
        {/* Its own hydration unit (see app/(site)/page.tsx). */}
        <Suspense>
          <TemplateStudio />
        </Suspense>
      </div>
    </>
  );
}
