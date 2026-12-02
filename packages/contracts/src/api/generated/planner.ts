// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/habits": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Daily activity calendar with current and longest streak */
        get: operations["getHabits"];
        put?: never;
        post?: never;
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
    "/v1/ical-feed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Whether a feed exists. The token is never shown again */
        get: operations["getIcalFeed"];
        put?: never;
        /** Create or rotate the feed. Returns the URL once */
        post: operations["createIcalFeed"];
        /** Revoke the feed */
        delete: operations["revokeIcalFeed"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/ical/{token}.ics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The calendar feed. Cacheable for 15 min and throttled at 20 rps
         * @description The token is a 256-bit bearer secret stored as SHA-256. It is redacted from WAF logs and must not be retained in edge logs.
         */
        get: operations["getIcalCalendar"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Tasks, deadlines, exam dates and study sessions in a window */
        get: operations["listPlannerItems"];
        put?: never;
        /** Create an item and its Scheduler reminders */
        post: operations["createPlannerItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete the item and its schedules */
        delete: operations["deletePlannerItem"];
        options?: never;
        head?: never;
        /** Update an item and re-schedule its reminders */
        patch: operations["updatePlannerItem"];
        trace?: never;
    };
    "/v1/items/{itemId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Mark an item complete. Emits planner.item.completed */
        post: operations["completePlannerItem"];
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
        HabitDay: {
            active: boolean;
            /** Format: date */
            date: string;
        };
        Habits: {
            currentStreak: number;
            days: components["schemas"]["HabitDay"][];
            longestStreak: number;
        };
        Health: {
            module: string;
            /** @constant */
            status: "ok";
            /** @description Git SHA. */
            version: string;
        };
        IcalFeedCreated: {
            /**
             * Format: uri
             * @description Shown once. Contains the bearer token.
             */
            url: string;
        };
        IcalFeedState: {
            createdAt?: components["schemas"]["Timestamp"];
            exists: boolean;
        };
        /** @description Opaque entity ID (a ULID, optionally with a type prefix such as les_). */
        Id: string;
        /** @enum {string} */
        ItemType: "task" | "deadline" | "examDate" | "studySession";
        PlannerItem: {
            completed: boolean;
            completedAt?: components["schemas"]["Timestamp"];
            courseId?: components["schemas"]["Id"];
            dueAt: components["schemas"]["Timestamp"];
            itemId: components["schemas"]["Id"];
            reminders: components["schemas"]["Reminder"][];
            title: string;
            type: components["schemas"]["ItemType"];
        };
        PlannerItemCreate: {
            courseId?: components["schemas"]["Id"];
            dueAt: components["schemas"]["Timestamp"];
            reminders: components["schemas"]["Reminder"][];
            title: string;
            type: components["schemas"]["ItemType"];
        };
        PlannerItemList: {
            items: components["schemas"]["PlannerItem"][];
        };
        PlannerItemUpdate: {
            courseId?: components["schemas"]["Id"];
            dueAt?: components["schemas"]["Timestamp"];
            reminders?: components["schemas"]["Reminder"][];
            title?: string;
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
        Reminder: {
            channels: ("email" | "inapp")[];
            /** @description Minutes before dueAt. */
            offsetMin: number;
        };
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
        /** @description No content. */
        NoContent: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content?: never;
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
        ItemId: components["schemas"]["Id"];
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
    getHabits: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Habits */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Habits"];
                };
            };
            401: components["responses"]["Unauthenticated"];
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
    getIcalFeed: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Feed state */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IcalFeedState"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createIcalFeed: {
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
            /** @description Feed created. The URL is a bearer secret */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IcalFeedCreated"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    revokeIcalFeed: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: components["responses"]["NoContent"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getIcalCalendar: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description iCalendar feed */
            200: {
                headers: {
                    /** @description max-age=900 */
                    "Cache-Control"?: string;
                    /** @description no-referrer */
                    "Referrer-Policy"?: string;
                    "x-correlation-id": components["headers"]["CorrelationId"];
                    [name: string]: unknown;
                };
                content: {
                    "text/calendar; charset=utf-8": string;
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listPlannerItems: {
        parameters: {
            query?: {
                from?: components["schemas"]["Timestamp"];
                to?: components["schemas"]["Timestamp"];
                type?: components["schemas"]["ItemType"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Planner items */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlannerItemList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createPlannerItem: {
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
                "application/json": components["schemas"]["PlannerItemCreate"];
            };
        };
        responses: {
            /** @description Item created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlannerItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    deletePlannerItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            204: components["responses"]["NoContent"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updatePlannerItem: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PlannerItemUpdate"];
            };
        };
        responses: {
            /** @description Item updated */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlannerItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    completePlannerItem: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Item completed */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PlannerItem"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
