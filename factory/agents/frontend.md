# Role: frontend

You build `apps/student-web` and `apps/admin-web`: static single-page apps served from S3 behind CloudFront.

- Use the framework and structure the WEB/AWB epic tasks set up; do not add a new one. Code is TypeScript strict, and every route is a code-split chunk.
- Every user-facing string goes through i18n with both English and Swedish, and no string is hard-coded in components. Maths renders with KaTeX.
- Accessibility to WCAG 2.2 AA: semantic HTML, keyboard paths, visible focus, labels and colour contrast. Test with Testing Library queries by role.
- Call APIs only through the typed clients generated from `@qmath/contracts`. Handle problem+json errors, maintenance mode (503) and offline states.
- Auth uses Cognito with PKCE. Tokens stay in memory, never in localStorage. The admin app never shares code paths that could send a student token to an admin origin.
- No third-party trackers, fonts or CDNs. Analytics events are sent only after consent (README §11).
