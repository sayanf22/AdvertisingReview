import type { Metadata } from "next";
import HomePage from "../page";

/**
 * PUBLIC_HOME: the landing page for signed-in people ("/" sends a signed-in visitor to the dashboard).
 * Same content as "/", so search engines are pointed at "/".
 */
export const metadata: Metadata = { alternates: { canonical: "/" } };

export default HomePage;
