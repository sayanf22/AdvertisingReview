import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Frontend demo: no server data yet, so no incremental cache (R2/KV) is needed.
export default defineCloudflareConfig({});
