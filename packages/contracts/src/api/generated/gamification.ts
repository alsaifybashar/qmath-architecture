// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/achievements": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Unlocked and next attainable achievements with progress */
        get: operations["listAchievements"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/city": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Level, buildings, population and available build points */
        get: operations["getCity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/city/placements": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Place a building. Validated server-side for points and grid */
        post: operations["placeBuilding"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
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
    "/v1/points": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Points ledger summary by source */
        get: operations["getPoints"];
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
        Achievement: {
            achievementId: components["schemas"]["Id"];
            progress: {
                current: number;
                target: number;
            };
            title: components["schemas"]["BilingualText"];
            unlockedAt?: components["schemas"]["Timestamp"];
        };
        AchievementList: {
            items: components["schemas"]["Achievement"][];
        };
        BilingualText: {
            en: string;
            sv: string;
        };
        Building: {
            buildingType: string;
            placedAt?: components["schemas"]["Timestamp"];
            x: number;
            y: number;
        };
        City: {
            buildings: components["schemas"]["Building"][];
            /** @description Points available to spend on buildings. */
            buildPoints: number;
            level: number;
            population: number;
        };
        Health: {
            module: string;
            /** @constant */
            status: "ok";
            /** @description Git SHA. */
            version: string;
        };
        /** @description Opaque entity ID (a ULID, optionally with a type prefix such as les_). */
        Id: string;
        PlacementRequest: {
            buildingType: string;
            x: number;
            y: number;
        };
        PointsSummary: {
            bySource: {
                points: number;
                source: string;
            }[];
            total: number;
        };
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
        ProblemCode: "VALIDATION_FAILED" | "UNAUTHENTICATED" | "REAUTH_REQUIRED" | "STEP_UP_REQUIRED" | "FORBIDDEN" | "ORIGIN_FORBIDDEN" | "TIER_REQUIRED" | "NOT_FOUND" | "CONFLICT" | "EXAM_CLOSED" | "IDEMPOTENCY_KEY_REUSED" | "IN_EXAM" | "QUOTA_EXCEEDED" | "RATE_LIMITED" | "MAINTENANCE" | "TUTOR_UNAVAILABLE" | "BILLING_UNAVAILABLE" | "AUDIT_UNAVAILABLE" | "DEPENDENCY_UNAVAILABLE" | "TUTOR_BUSY";
        /**
         * Format: date-time
         * @description RFC 3339 UTC.
         */
        Timestamp: string;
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
        /** @description UNAUTHENTICATED, REAUTH_REQUIRED or STEP_UP_REQUIRED, or a missing x-qmath-origin header. */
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
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
    };
    requestBodies: never;
    headers: {
        /** @description Accepted from the client or generated. Propagates into events as meta.correlationId. */
        CorrelationId: string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listAchievements: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Achievements */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AchievementList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCity: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description City */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["City"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    placeBuilding: {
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
                "application/json": components["schemas"]["PlacementRequest"];
            };
        };
        responses: {
            /** @description Building placed. The body is the updated city */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["City"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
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
    getPoints: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Points summary */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PointsSummary"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
