// Usage statistics with PostHog Cloud EU (see README, «Estadísticas de uso»).
// `key` is the project API key (starts with «phc_»). Empty = no banner, nothing loaded, nothing sent.
// It is not a secret: it only lets a page send events, and any visitor can see it. Never put a «phx_» personal key here.
export const ANALYTICS_CONFIG = {
  key: '',
  hosts: ['garridovic.github.io'] // only the published site: never localhost or tests
};
