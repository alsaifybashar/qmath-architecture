# ADR-0038: Student auth hardening (Cognito WAF and a same-origin token handler) and RCP federation exemptions

- **Status:** Accepted (2026-12-02; PO decision on the auth option). Amends ADR-0008 (the regional WAF is no longer deferred; token storage) and ADR-0002 (RCP STS statement).
- **Sources:** Well-Architected review v2 W2-14, W2-15, W2-16: SEC-03, SEC-04, SEC-05

## Context
Three gaps in how students sign in and how the platform authenticates:
- **Credential stuffing.** README §5.1 claimed a "compromised-credentials check", but that is a Cognito **Plus** feature and the student pool is on Essentials. The regional WAF on the pool was deferred.
- **Refresh token storage.** The 30-day refresh token sits in a cookie set by JavaScript, which cannot be HttpOnly. Stored XSS could therefore steal a 30-day session.
- **Federated STS.** The ADR-0002 RCP restricts STS to org principals. Federated callers (`AssumeRoleWithWebIdentity`, `AssumeRoleWithSAML`) have no `aws:PrincipalOrgID`, so GitHub OIDC (ADR-0023) and Identity Center sign-in would break.

## Decision
- **Cognito WAF at launch:**
  - A regional web ACL is associated with the student user pool (about USD 8.50/month).
  - It has a rate-based rule on the sign-in/token endpoints (per IP, 100 per 5 min) and the AWS managed IP reputation list.
  - The unsupported "compromised-credentials check" claim is removed.
  - A CloudWatch alarm fires on the sign-in failure ratio.
  - The UI promotes passkeys.
- **Same-origin token handler:**
  - A small `auth-token-handler` Lambda (behind `/api/auth/*`, same origin) performs the PKCE code exchange and refresh with Cognito.
  - It keeps the refresh token in a `__Host-qm_rt` cookie with `HttpOnly; Secure; SameSite=Strict; Path=/api/auth`.
  - The SPA holds only the short-lived access and ID tokens, in memory.
  - Logout revokes the refresh token.
  - The admin SPA keeps `sessionStorage`, which is acceptable for the admin plane given its 8 h sessions and phishing-resistant MFA, but is a candidate for the same handler later.
- **RCP federation exemptions:** the STS statement allows `AssumeRoleWithWebIdentity` and `AssumeRoleWithSAML` only when `aws:FederatedProvider` is the GitHub OIDC provider ARN or the Identity Center SAML provider, and `aws:ResourceOrgID` is the Qmath org. Both paths are added to the CI policy-simulator tests. Break-glass IAM users in the management account are outside the perimeter's effect.

## Consequences
- Adds about USD 8.50/month for the WAF, plus one small Lambda.
- The refresh token can no longer be read by JavaScript. The CSP and Trusted Types remain the main defences against XSS.
