// Approximate rate used only when no rate has ever been downloaded or typed on the device and the download fails.
// It ships with the code, so it is there whenever the app is (with or without offline mode).
// Written by `npm run update:rate` (then `npm run build:offline`); run both before a deploy to refresh it.
export const FALLBACK_RATE = Object.freeze({ rate: 174.48, date: '2026-12-03' });
