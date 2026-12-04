// Where the theme choice is saved. A new key, so everyone starts on "system": the old one
// ("litecast-theme") was saved on every visit, so it can't tell a real choice from the old default.
// Kept apart from theme-context.tsx so the server layout can read it.
export const THEME_KEY = "litecast-theme-choice";
