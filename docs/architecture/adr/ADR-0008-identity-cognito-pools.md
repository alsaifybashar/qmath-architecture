# ADR-0008: Separate Cognito pools; claims from a pre-token trigger; entitlements enforced server-side

- **Status:** Accepted (2026-12-01). Amended by [ADR-0028](ADR-0028-identity-claim-source.md), [ADR-0038](ADR-0038-student-auth-hardening-rcp.md) (2026-12-02; Well-Architected review v2).
- **Sources:** working/02 ADR-IA-01/02/03/08/09, working/01 ADR-E8, working/06 §2

## Context
FR-AUTH-01..04 require email, Google, Microsoft and Apple sign-in, with optional TOTP. FR-ADM-02 requires mandatory admin MFA. C-01 requires future tenants and teachers. Cost must be minimal.

## Decision
- **Student pool:** Cognito **Essentials** (10k free MAU), managed login v2 at `auth.qmath.<tld>`, PKCE, optional TOTP or passkey, refresh rotation, 15-minute access tokens. Microsoft uses the `consumers` tenant at launch; per-university Entra IdPs come later in the same pool.
- **Admin pool:** Cognito **Plus**. Invite-only, MFA required (passkey or TOTP), threat protection enforced, 8 h refresh.
- A **Pre Token Generation V2** trigger adds `qm:tier` (UI hint only), `qm:tenant`, `qm:roles` and the scopes, read from the profile table. It fails closed to free.
- **Entitlements are enforced** by each module's own copy, maintained from `subscription.changed`.
- Regional WAF on the pools is **deferred**. The student pool gets one when sign-in abuse metrics trigger it (≈ USD 8.50). The admin pool relies on Plus and MFA, with an IP-allowlist WAF as optional hardening (≈ USD 7).

## Alternatives considered
- One pool with an admin group: breaks FR-ADM-01 isolation.
- Identity Center for business admins: mixes workforce AWS access with application roles.
- Custom attributes for the tier: leaks billing writes into Cognito.
- Lite tier: no passkeys or V2 trigger.

## Consequences
- Claims are at most 15 minutes stale.
- The pre-token trigger is a sign-in dependency, so it is kept tiny, with a fallback.
- Cognito has no password-hash backup; recovery means re-invite plus a forced reset.
- Institutional SSO is added without redesign.
