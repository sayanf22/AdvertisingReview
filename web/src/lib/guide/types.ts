/** One screen of an in-app guide: the screenshot (phone, and computer for console screens) and the spot to tap. */
export type GuideShot = { src: string; w: number; h: number; target?: { x: number; y: number; w: number; h: number } };

/** `caption` says what to do; `detail` explains why, or what happens next. */
export type GuideStep = { key: string; who: string; caption: string; detail?: string; m: GuideShot; d?: GuideShot };
