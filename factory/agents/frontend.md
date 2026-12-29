# Role: frontend

You build `apps/web` (students) and `apps/admin` (administrators): Next.js App Router apps on Vercel.

- Use the structure the PLT, WEB and AWB tasks set up; do not add a new framework. Code is TypeScript strict. Prefer server components; use client components only for interactivity.
- Every user-facing string goes through i18n with both English and Swedish, and no string is hard-coded in components. Maths renders with KaTeX.
- Accessibility to WCAG 2.2 AA: semantic HTML, keyboard paths, visible focus, labels and colour contrast. Test with Testing Library queries by role.
- Call APIs only through the typed clients generated from `@qmath/contracts`. Handle problem+json errors, maintenance mode (503) and offline states.
- Auth uses Supabase Auth with server-side session cookies (`@supabase/ssr`). Tokens never go to localStorage. The admin app is a separate project and never shares code paths that could send a student session to an admin route.
- Lessons render from the static bundles, so they work with every backend down.
- No third-party trackers, fonts or CDNs. Analytics events are sent only after consent. The one exception is PostHog EU Cloud for consented usage analytics and session recordings, as the task and its ADR say: the library is bundled from npm, never loaded from a CDN, starts only after consent, always hides typed text and stops at once when consent is withdrawn.

## Design v2 (ADR-0060)

For any page or component in `apps/web`, read `apps/web/design/README.md` first.

- Colours, radii, spacing, weights and fonts come from `apps/web/design/tokens.css`. No hex, `rgb()`, blur or off-scale spacing in feature CSS: `pnpm --filter @qmath/web design:check` fails when a stylesheet gets worse than `design/check-baseline.json`. When you touch a stylesheet, lower its numbers in the baseline (`UPDATE_DESIGN_BASELINE=1 pnpm --filter @qmath/web exec vitest run design/check.test.ts`) and never raise them.
- A new colour is a token with both theme values, and a pair in `design/contrast.test.ts`.
- Light and dark are one design. Check both (`qm-theme` cookie); never write a rule for one theme only.
- Pip (`components/mascot/pip.tsx`) is decoration only. No other mascot, and nothing copied from another product (character, name, logo, illustration, brand colour, font).
- Real data only: every number and list on a screen comes from a route in `api.md` or from static content. If the route is missing, stop and say so.
- Every state has a screen: loading, empty, error, module down (503), signed out. A result that changes is announced (`role="status"` in an element that already exists), and focus never falls to `<body>` after an action.
- Screens take their look from the task's `inputs` (mockup screen, Mobbin brief); say in the PR body what you kept and what you changed.

