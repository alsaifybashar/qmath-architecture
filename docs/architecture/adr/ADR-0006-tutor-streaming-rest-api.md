# ADR-0006: Tutor uses API Gateway REST API response streaming

- **Status:** Accepted (2026-12-01)
- **Sources:** Binding decision 3; working/01 ADR-E2, working/03 ADR-C3, working/05 ADR-AI-5

## Context
The tutor must stream answers. HTTP APIs cannot stream. Agents 01 and 03 proposed REST API streaming, and agent 05 proposed a Lambda Function URL behind CloudFront OAC. The CloudFront origin read timeout of 60 s applies between chunks, and models with thinking can be silent for longer than that.

## Decision
- The tutor module uses an **API Gateway REST API** (Regional, stage `v1`, mapped as `tutor` on `origin-api`).
- `POST /v1/conversations/{id}/messages` uses Lambda proxy with `responseTransferMode: STREAM`, a 120 s integration timeout, a **Cognito user-pool authorizer** (student pool) and method throttling 20 rps / burst 40.
- The response is SSE (`text/event-stream`), with a `: ping` heartbeat **every 15 s**.
- CloudFront behaviour `/api/tutor/*`: caching disabled, compression off, origin read timeout 60 s.
- **Fallback:** a Lambda Function URL (`RESPONSE_STREAM`, `AWS_IAM`) behind CloudFront OAC. The function then verifies the JWT itself, and the SPA sends `x-amz-content-sha256`.

## Alternatives considered
- A Function URL with OAC (agent 05): JWT checks and throttling move into code, and every POST needs body hashing.
- WebSocket: a connection table, a 10-minute idle limit and frame limits for a request/response pattern.
- No streaming: 5–15 s of perceived latency.

## Consequences
- Managed authorization and throttling run before the Lambda is invoked.
- One extra API type to operate; it costs under USD 2/month at 10k.
- REST streaming in eu-north-1 must be verified before build, and the fallback is fully specified.
