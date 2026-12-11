import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { demoCode } from "@/lib/codes";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <SiteHeader setupHref={`/q/${demoCode.id}`} />
      <main className="flex-1">{children}</main>
      <SiteFooter />
    </>
  );
}
