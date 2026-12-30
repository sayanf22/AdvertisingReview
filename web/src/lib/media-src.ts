/**
 * Smaller copies of uploaded images (plan.md D4). Every dish upload is also stored as `{uuid}-320.webp`
 * (src/server/media/store.ts), and the media route answers that name with the full image for uploads made
 * before the copy existed, so the srcset below is always safe to use.
 */

export const SMALL_MEDIA_WIDTH = 320;

const MEDIA = /^\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.webp$/;

/** `/media/{uuid}-320.webp` for a `/media/{uuid}.webp` path, or null for anything else. */
export function smallMediaSrc(src?: string): string | null {
  const id = src ? MEDIA.exec(src)?.[1] : undefined;
  return id ? `/media/${id}-${SMALL_MEDIA_WIDTH}.webp` : null;
}

/** srcset for a dish photo (stored up to 640 px wide from the browser), or undefined for other images. */
export function dishSrcSet(src?: string): string | undefined {
  const small = smallMediaSrc(src);
  return small ? `${small} ${SMALL_MEDIA_WIDTH}w, ${src} 640w` : undefined;
}
