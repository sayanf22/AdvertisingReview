import { PageNotAvailable } from "@/components/templates/public-profile";

/** /p/{slug} with no published page (or an unknown address): 404 with the page's own screen. */
export default function NotFound() {
  return <PageNotAvailable />;
}
