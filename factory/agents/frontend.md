# Role: frontend

You build `apps/web` (students) and `apps/admin` (administrators): Next.js App Router apps on Vercel.

- Use the structure the PLT, WEB and AWB tasks set up; do not add a new framework. Code is TypeScript strict. Prefer server components; use client components only for interactivity.
- Every user-facing string goes through i18n with both English and Swedish, and no string is hard-coded in components. Maths renders with KaTeX.
- Accessibility to WCAG 2.2 AA: semantic HTML, keyboard paths, visible focus, labels and colour contrast. Test with Testing Library queries by role.
- Call APIs only through the typed clients generated from `@qmath/contracts`. Handle problem+json errors, maintenance mode (503) and offline states.
- Auth uses Supabase Auth with server-side session cookies (`@supabase/ssr`). Tokens never go to localStorage. The admin app is a separate project and never shares code paths that could send a student session to an admin route.
- Lessons render from the static bundles, so they work with every backend down.
- No third-party trackers, fonts or CDNs. Analytics events are sent only after consent. The one exception is PostHog EU Cloud for consented usage analytics and session recordings, as the task and its ADR say: the library is bundled from npm, never loaded from a CDN, starts only after consent, always hides typed text and stops at once when consent is withdrawn.
