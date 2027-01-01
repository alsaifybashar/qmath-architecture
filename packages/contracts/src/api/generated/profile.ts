// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Health */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Profile */
        get: operations["getMe"];
        put?: never;
        post?: never;
        /** Self-service erasure with typed confirmation. 7-day grace; the account is disabled immediately */
        delete: operations["requestErasure"];
        options?: never;
        head?: never;
        /** Update the profile. A new displayName, locale or timezone emits user.updated */
        patch: operations["updateMe"];
        trace?: never;
    };
    "/v1/me/consent": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Current consent categories and policy version */
        get: operations["getConsent"];
        /** Record consent. Appends to the ledger and emits user.consent.changed */
        put: operations["putConsent"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me/erasure/{erasureRequestId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Erasure status (works until finalisation) */
        get: operations["getErasure"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me/exports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The caller's GDPR exports, newest first. No download URL; the per-export GET signs one */
        get: operations["listExports"];
        put?: never;
        /** Request a GDPR export */
        post: operations["requestExport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/me/exports/{exportRequestId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Export status. When ready, a 15-minute presigned download URL */
        get: operations["getExport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        BilingualText: {
            en: string;
            sv: string;
        };
        ConsentState: {
            analytics: boolean;
            deviceSignals: boolean;
            marketingEmail: boolean;
            policyVersion: string;
            updatedAt?: components["schemas"]["Timestamp"];
        };
        ConsentUpdate: {
            analytics: boolean;
            bannerHash: string;
            deviceSignals: boolean;
            marketingEmail: boolean;
            policyVersion: string;
        };
        ErasureAccepted: {
            erasureRequestId: components["schemas"]["Ulid"];
            executeAt: components["schemas"]["Timestamp"];
        };
        ErasureRequest: {
            /** @constant */
            confirm: "DELETE";
        };
        ErasureStatus: {
            erasureRequestId: components["schemas"]["Ulid"];
            executeAt: components["schemas"]["Timestamp"];
            /** @enum {string} */
            status: "GRACE" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
        };
        ExportAccepted: {
            exportRequestId: components["schemas"]["Ulid"];
        };
        ExportPage: {
            /** @description ExportStatus without downloadUrl. */
            items: components["schemas"]["ExportStatus"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        ExportStatus: {
            /**
             * Format: uri
             * @description Presigned URL, present only when READY. Valid 15 minutes.
             */
            downloadUrl?: string;
            expiresAt?: components["schemas"]["Timestamp"];
            exportRequestId: components["schemas"]["Ulid"];
            requestedAt: components["schemas"]["Timestamp"];
            /** @enum {string} */
            status: "PENDING" | "PROCESSING" | "READY" | "FAILED" | "EXPIRED";
        };
        Health: {
            module: string;
            /** @constant */
            status: "ok";
            /** @description Git SHA. */
            version: string;
        };
        /** @enum {string} */
        Locale: "en" | "sv";
        /** @description Opaque cursor, or null on the last page. */
        NextCursor: string | null;
        /** @description RFC 9457 problem details, served as application/problem+json. */
        Problem: {
            code: components["schemas"]["ProblemCode"];
            correlationId: string;
            detail?: string;
            extra?: {
                [key: string]: unknown;
            };
            message?: components["schemas"]["BilingualText"];
            retryAfterSec?: number;
            status: number;
            title: string;
            /** Format: uri */
            type: string;
        };
        /** @enum {string} */
        ProblemCode: "VALIDATION_FAILED" | "UNAUTHENTICATED" | "REAUTH_REQUIRED" | "STEP_UP_REQUIRED" | "FORBIDDEN" | "TIER_REQUIRED" | "NOT_FOUND" | "CONFLICT" | "EXAM_CLOSED" | "IDEMPOTENCY_KEY_REUSED" | "IN_EXAM" | "QUOTA_EXCEEDED" | "RATE_LIMITED" | "MAINTENANCE" | "TUTOR_UNAVAILABLE" | "BILLING_UNAVAILABLE" | "AUDIT_UNAVAILABLE" | "DEPENDENCY_UNAVAILABLE" | "TUTOR_BUSY";
        Profile: {
            consent: components["schemas"]["ConsentState"];
            createdAt: components["schemas"]["Timestamp"];
            /**
             * Format: date
             * @description From 1900-01-01 to today.
             */
            dateOfBirth?: string;
            displayName: string;
            /** @description This and the next five are absent until the student has given them. */
            firstName?: string;
            lastName?: string;
            locale: components["schemas"]["Locale"];
            program?: string;
            /** @description 6 is year 6 or later. */
            studyYear?: number;
            theme: components["schemas"]["Theme"];
            tier: components["schemas"]["Tier"];
            /** @description IANA time zone name. */
            timezone: string;
            university?: string;
            userId: components["schemas"]["Ulid"];
        };
        ProfileUpdate: {
            /**
             * Format: date
             * @description From 1900-01-01 to today.
             */
            dateOfBirth?: string;
            displayName?: string;
            firstName?: string;
            lastName?: string;
            locale?: components["schemas"]["Locale"];
            program?: string;
            /** @description 6 is year 6 or later. */
            studyYear?: number;
            theme?: components["schemas"]["Theme"];
            timezone?: string;
            university?: string;
        };
        /** @enum {string} */
        Theme: "light" | "dark" | "system";
        /** @enum {string} */
        Tier: "free" | "premium";
        /**
         * Format: date-time
         * @description RFC 3339 UTC.
         */
        Timestamp: string;
        Ulid: string;
    };
    responses: {
        /** @description VALIDATION_FAILED. extra.errors[] lists the violations. */
        BadRequest: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description CONFLICT, EXAM_CLOSED or IDEMPOTENCY_KEY_REUSED. */
        Conflict: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description The module is healthy. */
        Health: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Health"];
            };
        };
        /** @description NOT_FOUND. */
        NotFound: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description Any other RFC 9457 problem. The code is one of ProblemCode. */
        ProblemDefault: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description RATE_LIMITED or QUOTA_EXCEEDED (extra.scope). */
        TooManyRequests: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
        /** @description UNAUTHENTICATED, REAUTH_REQUIRED or STEP_UP_REQUIRED. */
        Unauthenticated: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/problem+json": components["schemas"]["Problem"];
            };
        };
    };
    parameters: {
        /** @description Opaque cursor from a previous nextCursor. */
        Cursor: string;
        ExportRequestId: components["schemas"]["Ulid"];
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
        Limit: number;
    };
    requestBodies: never;
    headers: {
        /** @description Accepted from the client or generated. Propagates into events as meta.correlationId. */
        CorrelationId: string;
        /** @description Seconds to wait before retrying. */
        RetryAfter: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["Health"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The caller's profile */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    requestErasure: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ErasureRequest"];
            };
        };
        responses: {
            /** @description Erasure scheduled */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErasureAccepted"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updateMe: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProfileUpdate"];
            };
        };
        responses: {
            /** @description The updated profile */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getConsent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current consent */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConsentState"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putConsent: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConsentUpdate"];
            };
        };
        responses: {
            /** @description Consent recorded */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConsentState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getErasure: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                erasureRequestId: components["schemas"]["Ulid"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Erasure status */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErasureStatus"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listExports: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExportPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    requestExport: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Export queued */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExportAccepted"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            429: components["responses"]["TooManyRequests"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getExport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                exportRequestId: components["parameters"]["ExportRequestId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Export status */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExportStatus"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
