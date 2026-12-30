import type { Metadata } from "next";
import HomePage, { metadata as homeMetadata } from "../page";

/**
 * PUBLIC_HOME: the landing page for signed-in people ("/" sends a signed-in visitor to the dashboard).
 * Same content and metadata as "/", whose canonical URL points search engines at "/".
 */
export const metadata: Metadata = homeMetadata;

export default HomePage;
