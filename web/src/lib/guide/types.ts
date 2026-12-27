/** One screen of an in-app guide: the screenshot (phone, and computer for console screens) and the spot to tap. */
export type GuideShot = { src: string; w: number; h: number; target?: { x: number; y: number; w: number; h: number } };

export type GuideStep = { key: string; who: string; caption: string; m: GuideShot; d?: GuideShot };