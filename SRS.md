Qmath — Platform and Architecture Requirements
1. Context and vision
Qmath is a web-based learning platform for university students studying engineering, mathematics, calculus and related subjects. Its purpose is to make learning easier, more effective and engaging through interactive visualizations, adaptive learning, study planning and AI-assisted explanations.

The platform must be simple to use, secure, scalable, robust and inexpensive to operate. The platform runs on managed services: Vercel for the web applications and Supabase for the database, authentication, storage and scheduled jobs, both in Frankfurt, with AWS used for EU-only AI inference (Amazon Bedrock) and off-site backups (ADR-0043, ADR-0050). The architecture must support future expansion without requiring a major redesign.
Business and scope
- Business model: B2C at launch; university licences, teacher accounts, institutional SSO and multi-tenancy are future capabilities.
- Pricing: Freemium with limited content and lower AI quotas than the paid tier; affordable monthly subscription of SEK 100–200. Support subscription lifecycle management and payment-provider integration. External payment provider (e.g. Stripe); no card data stored or processed by Qmath.
- Clients: Desktop-first responsive web application; native apps and PWA are out of scope at launch.
- Languages: English and Swedish for both interface and learning content from launch; build in internationalization (i18n).
- Scale: Fewer than 1,000 registered students in year one, approximately 10,000 by year three, with capacity to grow beyond this without redesign.
- Budget: Target USD 200–300/month at launch, including Vercel, Supabase, AWS and AI. The original requirements also mention USD 3,000/month for infrastructure; its role as a future budget or ceiling requires confirmation. Minimize idle and per-user costs to support early ROI.
- Availability: 99.5% best-effort availability, daily backups and recovery within one working day. Single-region deployment in eu-central-1 (Frankfurt); no multi-region setup required, except EU AI inference where necessary.
- Data residency: Student data stored and processed in eu-central-1 (Frankfurt); where an AI model is unavailable there, inference must run in another EU region. Off-site backups and the audit copy (admin audit log and erasure ledger) may be kept in another EU region.
2. Functional requirements (SRS)
2.1 Authentication and administration
- Students register and sign in using verified email/password or Google, Microsoft or Apple. Support optional TOTP MFA, password reset and self-service account deletion.
- Provide a separate administration application/domain, inaccessible through public student authentication. Enforce MFA (TOTP or passkey/hardware key), authorized access and audit logging for administrators.
- Admin capabilities: search, view, suspend and manage accounts, subscriptions and refunds; GDPR data exports and erasure; system health and cost monitoring; feature flags and module-specific maintenance mode without redeployment.
- Provide a bilingual CMS for creating, versioning, reviewing and publishing courses, lessons, interactive visualizations and exam questions. Support Markdown, LaTeX, embedded widgets and draft/review/published states.
2.2 Learning and AI tutor
- Provide structured, internally authored courses with definitions, mathematical laws, explanations, examples and exercises as a reliable source of truth. Course content is not AI-generated.
- Use browser-based interactive graphs, 3D surfaces, animations and step-by-step visualizations to simplify complex concepts without server-side visualization compute.
- Provide a contextual AI tutor (e.g. Claude through Amazon Bedrock in an EU region) that automatically uses the active lesson or exercise, answers questions and renders mathematical expressions in LaTeX.
- Apply daily/monthly AI quotas by subscription tier, route simple questions to cheaper models and enforce a global monthly AI spending cap.
- Store tutor questions and answers to identify learning difficulties and improve the student profile, subject to privacy and retention requirements.
2.3 Adaptive learning and analytics
- Build a student profile covering strengths, weaknesses, study habits, techniques, interactions, clicks, time spent, achievements, scores, pass/fail results and attempts.
- Adapt learning paths, questions, exam practice and recommendations to the student's knowledge and progress.
- Provide a smart dashboard presenting progress over time, strengths, weaknesses, study habits and actionable recommendations, including what topic to study next.
- Collect learning events asynchronously through an independent tracking pipeline so analytics failures cannot interrupt learning. Non-essential tracking requires consent.
- Enable product owners to analyze consented interaction data and identify UI/UX improvements.
2.4 Simulated examinations
- Provide timed, automatically submitted practice exams based on course content and previous exams where available.
- Randomize questions and suitable numerical parameters to create varied attempts.
- Automatically grade multiple-choice, true/false, numerical answers with tolerance and units, and symbolic expressions using mathematical equivalence (e.g. SymPy).
- Use AI to automatically grade step-by-step and free-text solutions, provide step-level feedback and count usage against the AI quota.
- Feed exam scores, pass/fail status, duration and attempts into the student profile.
2.5 Planning and gamification
- Provide a study planner with deadlines, exam dates and to-do lists, supported by email (e.g. an EU email provider such as Resend) and in-app reminders.
- Offer an iCal feed for Google, Outlook and Apple calendars.
- Visualize study consistency through habit chains and progress indicators.
- Introduce city-building gamification: students begin with a small city that develops as they study, answer questions, complete lessons and pass exams. Keep achievements attainable and the experience academically credible.
3. Data collection and privacy
- Collect learning and technical information only for defined purposes. Non-essential behavioral and device tracking must be opt-in through a consent banner, with consent withdrawal available at any time.
- Subject to consent and browser capabilities, collect device/browser information, network type and effective speed, battery level, orientation, available audio-output information, settings, theme preference, screen resolution and time zone. Wi-Fi SSID is unavailable to standard web applications; use network type and effective speed instead. Battery information is collected only where supported (e.g. compatible Chromium browsers); audio information is limited to browser-exposed data. Skip unsupported signals.
- Pseudonymize analytics using identifiers separated from direct personal information, such as names and email addresses.
- Define retention periods, aggregate raw events where appropriate and delete raw data after the specified period.
- Support student data access, export and erasure. Keep payment card information entirely with the external payment provider.
- Maintain EU data residency for storage, processing and AI inference.
4. Architecture and non-functional requirements
- Modularity and resilience: Independently deployable authentication, content, AI tutor, exams, analytics, planner, notifications and administration modules. Isolate failures; for example, tutor outages must not prevent lessons or exams from functioning.
- Integration: Use well-defined APIs and asynchronous events to decouple modules and enable future functionality, including university licences, teacher dashboards, additional languages and native apps. Future teacher accounts must support monitoring student understanding, progress and learning difficulties; university customers are not required at launch.
- Cost efficiency: Prefer serverless, pay-per-use services and avoid unnecessary always-on resources. Minimize costs during idle periods and scale spending with actual usage.
- Scalability: Each module must scale independently to accommodate increasing users, requests and data volumes without redesign.
- Security by design and defense in depth: HTTPS, encryption at rest and in transit, least-privilege IAM, managed secrets, WAF, rate limiting, mandatory administrator MFA and administrative audit logs. Segment infrastructure into separate networks/VPCs where applicable to enforce isolation while keeping complexity and costs manageable.
- Observability: Monitor errors, latency, uptime, Vercel, Supabase and AWS costs and AI token usage. Provide admin dashboards and alarms when operational or spending limits are crossed.
- Maintainability: Keep architecture understandable, documented and easy to troubleshoot. Provide a long-term maintenance plan and dedicated maintenance tooling accessible only to authorized developers and system administrators with mandatory MFA.
- Deployment: Define infrastructure and database schema as code (e.g. SQL migrations with the Supabase CLI and versioned platform configuration), automate CI/CD and maintain separate development and production environments.
- Recovery: Daily backups and a recovery process aligned with the availability target and one-working-day recovery objective.
5. UI/UX and product principles
- Deliver a smooth, responsive and intuitive interface with consistent layout, spacing, typography, harmonious, visually relaxing colors and purposeful animations.
- Minimize cognitive load and avoid overwhelming students with unnecessary information. Use visual hierarchy and meaningful colors to communicate status and progress quickly.
- Prioritize interactive learning, smooth discovery and navigation, achievable milestones and actionable feedback; make success feel attainable.
- Balance gamification with academic credibility so students and future university customers can trust the platform.
- Use consented interaction analytics to continuously improve usability and learning experiences.
6. Architecture objective
Design a complete architecture on Vercel and Supabase, with AI through Amazon Bedrock in the EU, that satisfies these requirements while balancing security, scalability, resilience, operational simplicity and low total cost. The design must support the affordable subscription model and future institutional adoption without requiring fundamental architectural changes.
