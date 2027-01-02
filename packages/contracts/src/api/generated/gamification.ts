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
        /**
         * Level, buildings, population and available build points
         * @deprecated
         */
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
        /**
         * Place a building. Validated server-side for points and grid
         * @deprecated
         */
        post: operations["placeBuilding"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/focus-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start a focus session. It ends by itself */
        post: operations["startFocusSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/focus-sessions/{sessionId}/end": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End a focus session early */
        post: operations["endFocusSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goal": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Set the daily goal. It counts from the next island */
        put: operations["setGoal"];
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
    "/v1/island": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The island of this week. Settles a focus session whose time is up */
        get: operations["getIsland"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/islands": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Finished islands, newest first */
        get: operations["listIslands"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/islands/{weekStart}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Week in review of one island */
        get: operations["getIslandReview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/islands/{weekStart}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Mark a finished island as reviewed */
        post: operations["markIslandReviewed"];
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
    "/v1/presence": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * The student is on this course now. Answers with how many others are
         * @description Sent when a page of the course opens and every 5 minutes while it is visible. `404` where the study map is off.
         */
        put: operations["reportPresence"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/presence/sharing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Whether the student chose to be counted at their university */
        get: operations["getCampusSharing"];
        /** Be counted at the university whose network the student is on, or stop */
        put: operations["setCampusSharing"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/progress": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Days and topics of the last year */
        get: operations["getProgress"];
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
        /** @enum {string} */
        Biome: "tropical" | "winter" | "volcano" | "crystal" | "mountain" | "autumn";
        Building: {
            buildingType: string;
            placedAt?: components["schemas"]["Timestamp"];
            x: number;
            y: number;
        };
        /** @enum {string} */
        Campus: "liu" | "kth";
        CampusSharing: {
            share: boolean;
        };
        CampusSharingUpdate: {
            /** @description The privacy policy the student saw. */
            policyVersion: string;
            share: boolean;
        };
        City: {
            buildings: components["schemas"]["Building"][];
            /** @description Points available to spend on buildings. */
            buildPoints: number;
            level: number;
            population: number;
        };
        FocusResult: {
            minutes: number;
            /** @description After the daily cap on self-reported work. */
            xp: number;
        };
        FocusSession: {
            endsAt: components["schemas"]["Timestamp"];
            sessionId: components["schemas"]["Id"];
            startedAt: components["schemas"]["Timestamp"];
            topicId?: components["schemas"]["Id"];
        };
        FocusSessionCreate: {
            /** @enum {integer} */
            minutes: 15 | 25 | 45 | 60 | 90;
            topicId?: components["schemas"]["Id"];
        };
        Goal: {
            /** @enum {integer} */
            dailyXp: 20 | 40 | 70;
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
        Island: {
            biome: components["schemas"]["Biome"];
            /**
             * @description The goal of the next island. This one has xpPerLevel.
             * @enum {integer}
             */
            dailyGoal: 20 | 40 | 70;
            focus?: components["schemas"]["FocusSession"];
            level: number;
            /**
             * Format: date
             * @description The newest finished island, when it is not reviewed.
             */
            reviewWeek?: string;
            today: {
                /** Format: date */
                date: string;
                focusMin: number;
                selfReportedMax: number;
                selfReportedXp: number;
                xp: number;
            };
            topics: components["schemas"]["IslandTopic"][];
            /** Format: date */
            weekStart: string;
            xp: number;
            xpPerLevel: number;
        };
        IslandPage: {
            items: components["schemas"]["IslandSummary"][];
            nextCursor: string | null;
        };
        IslandReview: {
            bySource: {
                count: number;
                source: string;
                xp: number;
            }[];
            island: components["schemas"]["IslandSummary"];
            topics: components["schemas"]["IslandTopic"][];
        };
        IslandSummary: {
            biome: components["schemas"]["Biome"];
            focusMin: number;
            level: number;
            /** Format: date */
            weekStart: string;
            xp: number;
            xpPerLevel: number;
        };
        IslandTopic: {
            /** @description The topic has reached mastery 0.7 at some time. */
            strong: boolean;
            topicId: components["schemas"]["Id"];
            /** @description XP of this week that belongs to the topic. */
            xp: number;
        };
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
        Presence: {
            /** @description Where the student is counted now. Absent without the choice or on another network. */
            campus?: components["schemas"]["Campus"];
            /** @description Universities with at least 10 of them, most first. */
            campuses: {
                campus: components["schemas"]["Campus"];
                students: number;
            }[];
            /** @description Other students on the course in the last 10 minutes, rounded down to 5. 0 means fewer than 10. */
            others: number;
            /** @description Whether the student wants to be counted at their university. */
            sharing: boolean;
        };
        PresenceReport: {
            courseId: components["schemas"]["Id"];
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
        ProblemCode: "VALIDATION_FAILED" | "UNAUTHENTICATED" | "REAUTH_REQUIRED" | "STEP_UP_REQUIRED" | "FORBIDDEN" | "TIER_REQUIRED" | "NOT_FOUND" | "CONFLICT" | "EXAM_CLOSED" | "IDEMPOTENCY_KEY_REUSED" | "IN_EXAM" | "QUOTA_EXCEEDED" | "RATE_LIMITED" | "MAINTENANCE" | "TUTOR_UNAVAILABLE" | "BILLING_UNAVAILABLE" | "AUDIT_UNAVAILABLE" | "DEPENDENCY_UNAVAILABLE" | "TUTOR_BUSY";
        Progress: {
            days: {
                /** Format: date */
                date: string;
                focusMin: number;
                xp: number;
            }[];
            topics: {
                focusMin: number;
                topicId: components["schemas"]["Id"];
                xp: number;
            }[];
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
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
        Limit: number;
        /** @description The Monday of the week. */
        WeekStart: string;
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
    startFocusSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FocusSessionCreate"];
            };
        };
        responses: {
            /** @description The running session */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FocusSession"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    endFocusSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                sessionId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description What the session gave */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FocusResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    setGoal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Goal"];
            };
        };
        responses: {
            /** @description The goal */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Goal"];
                };
            };
            400: components["responses"]["BadRequest"];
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
    getIsland: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Island */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Island"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listIslands: {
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
            /** @description Page of islands */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IslandPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getIslandReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The Monday of the week. */
                weekStart: components["parameters"]["WeekStart"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Week in review */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["IslandReview"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    markIslandReviewed: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The Monday of the week. */
                weekStart: components["parameters"]["WeekStart"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Reviewed */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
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
    reportPresence: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PresenceReport"];
            };
        };
        responses: {
            /** @description The others */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Presence"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCampusSharing: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The choice */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampusSharing"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    setCampusSharing: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CampusSharingUpdate"];
            };
        };
        responses: {
            /** @description The choice */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CampusSharing"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getProgress: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Progress */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Progress"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
