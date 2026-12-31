// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/dashboard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Progress over time, strengths and weaknesses per topic, study habits, streak summary and top recommendation */
        get: operations["getDashboard"];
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
    "/v1/insights": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Patterns and counts from the student's own exercise answers, computed on request and never stored (ADR-0063) */
        get: operations["getInsights"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mastery": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Mastery from 0 to 1 per topic */
        get: operations["getMastery"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/practice-sets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Select exercises to practise one by one with POST /exams/v1/exercises/{exerciseId}/attempts (ADR-0055) */
        post: operations["createPracticeSet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/recommendations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Ranked study-next items */
        get: operations["listRecommendations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/recommendations/{recommendationId}/dismiss": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Dismiss a recommendation, optionally snoozing it */
        post: operations["dismissRecommendation"];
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
        Dashboard: {
            /** @description The last final exam results, oldest first. Absent until the student has one. */
            examResults?: components["schemas"]["ExamResult"][];
            /** @description With examResults: the topics that lost most points over those exams, most first. Only exams stored with their topics count. */
            examTopics?: components["schemas"]["ExamTopic"][];
            progress: components["schemas"]["ProgressPoint"][];
            /** @description True when there is no topRecommendation because the student snoozed it: at least one recommendation is snoozed now and its item is still published. Absent otherwise. */
            recommendationSnoozed?: boolean;
            /** @description Topics whose review is due today (Europe/Stockholm), longest due first. A topic without a published exercise is left out. */
            reviewToday?: components["schemas"]["ReviewTopic"][];
            streak: {
                current: number;
                longest: number;
            };
            strengths: components["schemas"]["TopicMastery"][];
            studyHabits: {
                activeDaysLast30: number;
                avgSessionMin: number;
            };
            topRecommendation?: components["schemas"]["Recommendation"];
            weaknesses: components["schemas"]["TopicMastery"][];
        };
        DismissRequest: {
            snoozeDays?: number;
        };
        ExamResult: {
            /**
             * Format: date
             * @description Europe/Stockholm date of the grade.
             */
            date: string;
            passed: boolean;
            share: number;
        };
        ExamTopic: {
            lostPoints: number;
            topicId: components["schemas"]["Id"];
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
        /** @description IMPROVING: later against earlier answers on the same topic and level. FORGETTING: after a break of 14 days or more against within 7 days; only exercise answers count as practice, so an exam on the topic does not end a break (known limit). TOO_FAST: under half the usual time against the rest. */
        InsightComparison: {
            answers: number;
            /** @enum {string} */
            code: "IMPROVING" | "FORGETTING" | "TOO_FAST";
            /** @description TOO_FAST only: the newest quick first tries that were wrong, oldest first. The student may not be able to open them all. */
            exerciseIds?: components["schemas"]["Id"][];
            /** @constant */
            kind: "claim";
            /** @description Share of right first tries in the situation of the claim. */
            now: number;
            other: number;
            /** @description FORGETTING only: the topic whose review has been due longest. Absent when none is due. */
            topicId?: components["schemas"]["Id"];
        };
        InsightFinding: components["schemas"]["InsightComparison"] | components["schemas"]["InsightHints"] | components["schemas"]["InsightReviewDue"] | components["schemas"]["InsightOpenMistakes"];
        InsightHints: {
            /** @constant */
            code: "HINTS";
            /** @constant */
            kind: "claim";
            /** @description The latest right first tries. */
            right: number;
            /** @description The topic with most of them. Absent when the exercises have no topic. */
            topicId?: components["schemas"]["Id"];
            /** @description How many of right used a hint. */
            withHint: number;
        };
        InsightLevel: {
            /** @enum {string} */
            difficulty: "easy" | "medium" | "hard";
            firstTries: number;
            /** @description The first tries in groups of 20, oldest group first, counted back from the newest one. The oldest that fill no group are left out. */
            groups: {
                right: number;
                /**
                 * Format: date
                 * @description Europe/Stockholm date of the last answer in the group.
                 */
                until: string;
            }[];
            /** @description First tries that were right. */
            right: number;
        };
        /** @description Exercises the student can open now: published, and not premium without access. open: the exercises of GET /exams/v1/mistakes, also when the newest answer could not be read or is older than the newest 1,000. repaired: among the newest 1,000 answers, those answered wrong whose latest readable answer is right and that are not open. The page /mistakes can show fewer: it leaves out exercises of a lesson that is offline, which only content knows. */
        InsightMistakes: {
            open: number;
            repaired: number;
        };
        InsightOpenMistakes: {
            /** @constant */
            code: "OPEN_MISTAKES";
            /** @constant */
            kind: "fact";
            open: number;
            /** @description Open and repaired together. */
            wrong: number;
        };
        InsightReviewDue: {
            /** @constant */
            code: "REVIEW_DUE";
            /** @description The length of reviewToday. */
            count: number;
            /** @constant */
            kind: "fact";
            /** @description The first of reviewToday. */
            topicId: components["schemas"]["Id"];
        };
        /** @description Counts come from the newest 1,000 exercise answers. An answer that could not be read is left out: it is not a wrong answer. Open mistakes are the exception (InsightMistakes). Without the answers (answersAvailable is false) findings is empty, and firstTries, levels, mistakes and the counts of each topic are absent. */
        Insights: {
            answersAvailable: boolean;
            /** @description In a fixed order, claims before facts. A claim is a pattern that passed its test; say "goes together with", never a cause. A finding can name a topic that is not in topics, such as one the student only repeated. */
            findings: components["schemas"]["InsightFinding"][];
            /** @description Exercises whose first answer is among the counted ones. Facts are shown from 10. */
            firstTries?: number;
            /** @description Easy, medium, hard. An exercise without a level counts as medium. */
            levels?: components["schemas"]["InsightLevel"][];
            mistakes?: components["schemas"]["InsightMistakes"];
            /** @description As in Dashboard. */
            reviewToday: components["schemas"]["ReviewTopic"][];
            /** @description Every topic with a mastery value, by topicId. */
            topics: components["schemas"]["InsightTopic"][];
        };
        InsightTopic: {
            /** @description Exercise answers counted here. 0 with a reviewOn: practised in an exam, or with no readable answer among the newest 1,000. */
            answers?: number;
            firstTries?: number;
            /** @description Right or wrong for the last answers, repeats too, oldest first. */
            lastFive?: boolean[];
            /**
             * Format: date
             * @description The last date the topic was practised, in an exercise or a graded exam (Europe/Stockholm). Absent when reviewOn is.
             */
            lastPractisedOn?: string;
            /** @description A topic never practised has the starting value 0.3: it is not weak. Never practised means no reviewOn and answers 0 or absent. */
            mastery: number;
            mistakes?: components["schemas"]["InsightMistakes"];
            /**
             * Format: date
             * @description When the topic returns for review (Europe/Stockholm); past or today when due. Absent for a topic the student only read about. An exercise that moved to such a topic later gives it answers without a reviewOn: it is practised.
             */
            reviewOn?: string;
            /** @description First tries that were right. */
            right?: number;
            /** @description Of right, those with a hint. */
            rightWithHint?: number;
            topicId: components["schemas"]["Id"];
        };
        MasteryList: {
            courseId?: components["schemas"]["Id"];
            items: components["schemas"]["TopicMastery"][];
        };
        PracticeSet: {
            /** @description Exercises the student has not attempted come first. The list can hold exercises the student cannot open (premium); GET /content/v1/exercises leaves those out. */
            itemIds: components["schemas"]["Id"][];
            /** @description How many of itemIds, from the first, the student has not attempted. */
            unattemptedCount: number;
        };
        PracticeSetRequest: {
            courseId: components["schemas"]["Id"];
            /** @enum {string} */
            focus: "weak" | "mixed";
            size: number;
            /** @description Only exercises on this topic of the course. */
            topicId?: components["schemas"]["Id"];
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
        ProgressPoint: {
            /** Format: date */
            date: string;
            mastery: number;
        };
        Recommendation: {
            /** @description The course of the item. */
            courseId?: components["schemas"]["Id"];
            id: components["schemas"]["Id"];
            reason: components["schemas"]["BilingualText"];
            reasonCode: string;
            recommendationId: components["schemas"]["Id"];
            /** @description The topic an exercise is recommended for. Absent for other items. */
            topicId?: components["schemas"]["Id"];
            /** @description Kind of item to study, for example lesson, exercise or exam. */
            type: string;
        };
        RecommendationList: {
            items: components["schemas"]["Recommendation"][];
        };
        ReviewTopic: {
            /** @description A course with a published exercise on the topic, to practise it in. */
            courseId: components["schemas"]["Id"];
            /** @description The newest exercises on the topic in the course. The student may not be able to open them; GET /content/v1/exercises leaves those out. */
            exerciseIds: components["schemas"]["Id"][];
            topicId: components["schemas"]["Id"];
        };
        TopicMastery: {
            mastery: number;
            topicId: components["schemas"]["Id"];
        };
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
        /** @description FORBIDDEN or TIER_REQUIRED. */
        Forbidden: {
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
    getDashboard: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Dashboard */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Dashboard"];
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
    getInsights: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Insights, also when the answers cannot be read (answersAvailable is false) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Insights"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getMastery: {
        parameters: {
            query?: {
                courseId?: components["schemas"]["Id"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Mastery per topic */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MasteryList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createPracticeSet: {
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
                "application/json": components["schemas"]["PracticeSetRequest"];
            };
        };
        responses: {
            /** @description Selected items */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PracticeSet"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listRecommendations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recommendations (best first) */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RecommendationList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    dismissRecommendation: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                recommendationId: components["schemas"]["Id"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["DismissRequest"];
            };
        };
        responses: {
            204: components["responses"]["NoContent"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
