// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/exam-templates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Exam templates with duration, question count and premium flag */
        get: operations["listExamTemplates"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Exam attempt history */
        get: operations["listExams"];
        put?: never;
        /** Start an exam from a template. Creates the auto-submit schedule and emits exam.started */
        post: operations["startExam"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams/{attemptId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Status, remaining seconds (server clock) and saved answers. Lazily submits an expired attempt
         * @description 403 TIER_REQUIRED when the attempt is no longer ACTIVE, has a premium question and the caller has no premium entitlement (exams' own copy). A running attempt is always served.
         */
        get: operations["getExam"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams/{attemptId}/answers/{questionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Autosave an answer. EXAM_CLOSED after deadline plus 15 s
         * @description 409 CONFLICT when the server holds a different answer that was typed later, with that answer in extra.answer. Nothing is stored. Sending the stored answer again always succeeds.
         */
        put: operations["saveExamAnswer"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams/{attemptId}/result": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Per-question score, step feedback and gradingStatus. Poll until COMPLETE */
        get: operations["getExamResult"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams/{attemptId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Solutions, available only after SUBMITTED
         * @description 403 TIER_REQUIRED when the attempt has a premium question and the caller has no premium entitlement (exams' own copy).
         */
        get: operations["getExamReview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exams/{attemptId}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Manual submit. Conditional ACTIVE to SUBMITTED, symbolic items queued. Emits exam.submitted */
        post: operations["submitExam"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exercise-attempts/{attemptId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Poll an async attempt (GRADING_DEFERRED or GRADING_AI until graded) */
        get: operations["getExerciseAttempt"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exercise-draws": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's next random numbers in exercises, as the question with its numbers
         * @description In the order of `ids`. An exercise is left out when it has no random numbers, is not published, or is premium while
         *     the caller has no premium entitlement (exams' own copy). Nothing is stored: the same draw comes back until the
         *     caller has another attempt with random numbers or the question gets a new version.
         */
        get: operations["listExerciseDraws"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exercises/{exerciseId}/attempts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Attempt history */
        get: operations["listExerciseAttempts"];
        put?: never;
        /**
         * Submit an answer. 200 when graded synchronously, 202 when grading is AI or deferred
         * @description An exercise with random numbers needs `draw`: the one of listExerciseDraws, or one the caller already has an attempt
         *     with, which is graded against the question of that attempt. Without it the answer is 400. Any other draw is
         *     409 CONFLICT with the present question in `extra`: `{draw, stem}`, or only `{stem}` when the exercise has no random
         *     numbers any more. Nothing is stored then.
         */
        post: operations["submitExerciseAttempt"];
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
    "/v1/lessons/{lessonId}/exercise-attempts/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's latest attempt at each published exercise of a lesson, ordered by exerciseId
         * @description Exercises without an attempt are left out. Premium exercises are left out without a premium entitlement. The lesson page calls it after render; a lesson never needs it to render.
         */
        get: operations["listLatestLessonExerciseAttempts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mistakes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The exercises whose newest graded attempt of the caller was wrong, newest first
         * @description Each item is that attempt. An attempt that waits for its grade, or got none, does not take an exercise off the list; a right one does. Unpublished exercises are left out, and premium ones without a premium entitlement.
         */
        get: operations["listMistakes"];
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
        /** @description The learner's answer. Its shape depends on the question type (option IDs, a number with units, an expression or free text). */
        Answer: unknown;
        AnswerSave: {
            answer: components["schemas"]["Answer"];
            /** @description How long before this request was sent the answer was typed, in ms on the client's clock. Absent means 0. Never counted as earlier than the start of the attempt. */
            typedAgoMs?: number;
        };
        Attempt: {
            attemptId: components["schemas"]["Id"];
            correct?: boolean;
            draw?: components["schemas"]["Draw"];
            exerciseId: components["schemas"]["Id"];
            feedback?: string;
            maxScore?: number;
            score?: number;
            /** @description Step-by-step solution in Markdown with LaTeX, returned on every attempt, right or wrong (ADR-0047). Omitted for a premium exercise when the caller has no premium entitlement (exams' own copy). */
            solution?: string;
            status: components["schemas"]["AttemptStatus"];
            stem?: components["schemas"]["DrawnStem"];
            steps?: components["schemas"]["StepFeedback"][];
            submittedAt: components["schemas"]["Timestamp"];
        };
        AttemptGraded: {
            correct: boolean;
            draw?: components["schemas"]["Draw"];
            feedback: string;
            maxScore: number;
            score: number;
            /** @description Step-by-step solution in Markdown with LaTeX, returned on every attempt, right or wrong (ADR-0047). */
            solution?: string;
            /**
             * @description UNDETERMINED means the answer could not be read: it scores 0, the solution is still returned, and it is not retried (ADR-0047).
             * @enum {string}
             */
            status?: "GRADED" | "UNDETERMINED";
            stem?: components["schemas"]["DrawnStem"];
        };
        AttemptPage: {
            items: components["schemas"]["Attempt"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        AttemptPending: {
            attemptId: components["schemas"]["Id"];
            draw?: components["schemas"]["Draw"];
            /** @description Step-by-step solution in Markdown with LaTeX; it does not wait for grading (ADR-0047). */
            solution?: string;
            /** @enum {string} */
            status: "GRADING_AI" | "GRADING_DEFERRED";
            stem?: components["schemas"]["DrawnStem"];
        };
        /**
         * @description NOT_GRADED means the AI could not grade the answer (ADR-0047), or the symbolic check did not finish within its expiry window (7 days).
         * @enum {string}
         */
        AttemptStatus: "GRADED" | "GRADING_AI" | "GRADING_DEFERRED" | "NOT_GRADED" | "UNDETERMINED";
        AttemptSubmission: {
            answer: components["schemas"]["Answer"];
            draw?: components["schemas"]["Draw"];
            /** @description Seconds from the first sight of the exercise on screen to the send, while the page was visible, 0 to 3600. The server clamps a value outside the range and refuses one that is not a number with 400. Absent means 0, not measured. */
            durationSec?: number;
            /** @description How many hints the student opened since the last accepted answer, 0 to 3. The server clamps a value outside the range and refuses one that is not a number with 400. Absent means 0. */
            hintsUsed?: number;
        };
        BilingualText: {
            en: string;
            sv: string;
        };
        /** @description Names the version of the question and the number of the caller's draw, not the numbers drawn. For one caller and exercise, the same draw always means the same numbers. Opaque to clients. */
        Draw: string;
        /** @description The question with its random numbers. Only for an attempt with random numbers, together with draw. */
        DrawnStem: string;
        ExamItemStatus: {
            questionId: components["schemas"]["Id"];
            status: components["schemas"]["ItemStatus"];
        };
        /**
         * @description adaptive is practice on the weak topics: the same timed attempt with the questions of the topics under mastery 0.4 first. It has no pass mark and never counts in an exam result.
         * @enum {string}
         */
        ExamMode: "timed" | "adaptive";
        ExamPage: {
            items: components["schemas"]["ExamSummary"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description A randomised question. Never carries the answer. */
        ExamQuestion: {
            /** @description Only when the answer is a matrix, a vector (one column) or a basis (a vector per column): its size. The answer is one string, with ; between cells and | between rows: 1;2|3;4 (ADR-0064). */
            grid?: {
                cols: number;
                rows: number;
            };
            maxScore?: number;
            options?: string[];
            questionId: components["schemas"]["Id"];
            stem: string;
            type: string;
        };
        ExamResult: {
            attemptId: components["schemas"]["Id"];
            gradingStatus: components["schemas"]["GradingStatus"];
            items: components["schemas"]["ExamResultItem"][];
            maxScore?: number;
            mode?: components["schemas"]["ExamMode"];
            passed?: boolean;
            score?: number;
        };
        ExamResultItem: {
            feedback?: string;
            maxScore?: number;
            questionId: components["schemas"]["Id"];
            score?: number;
            status: components["schemas"]["ItemStatus"];
            steps?: components["schemas"]["StepFeedback"][];
        };
        ExamReview: {
            attemptId: components["schemas"]["Id"];
            items: components["schemas"]["ExamReviewItem"][];
        };
        ExamReviewItem: {
            answer?: components["schemas"]["Answer"];
            questionId: components["schemas"]["Id"];
            /** @description Step-by-step solution in Markdown with LaTeX. */
            solution: string;
            /** @description AI step feedback for an AI-graded item, stored by exams (ADR-0047). */
            steps?: components["schemas"]["StepFeedback"][];
        };
        ExamStart: {
            mode: components["schemas"]["ExamMode"];
            /**
             * @deprecated
             * @description Always refused with 400 VALIDATION_FAILED. A practice set is solved as single exercises (ADR-0055).
             */
            practiceSet?: {
                itemIds: components["schemas"]["Id"][];
            };
            templateId?: components["schemas"]["Id"];
        } & (unknown | unknown);
        ExamStarted: {
            attemptId: components["schemas"]["Id"];
            deadline: components["schemas"]["Timestamp"];
            questions: components["schemas"]["ExamQuestion"][];
            /** @description Only for mode adaptive (practice): true when the weak topics could not be read in time and the normal draw was used. */
            weakTopicsUnavailable?: boolean;
        };
        ExamState: {
            /** @description Saved answers keyed by questionId. */
            answers: {
                [key: string]: components["schemas"]["Answer"];
            };
            attemptId: components["schemas"]["Id"];
            deadline: components["schemas"]["Timestamp"];
            mode?: components["schemas"]["ExamMode"];
            questions: components["schemas"]["ExamQuestion"][];
            /** @description Computed from the server clock. */
            remainingSec: number;
            status: components["schemas"]["ExamStatus"];
        };
        /** @enum {string} */
        ExamStatus: "ACTIVE" | "SUBMITTED";
        ExamSubmitted: {
            attemptId: components["schemas"]["Id"];
            gradingStatus: components["schemas"]["GradingStatus"];
            items: components["schemas"]["ExamItemStatus"][];
        };
        ExamSummary: {
            attemptId: components["schemas"]["Id"];
            gradingStatus?: components["schemas"]["GradingStatus"];
            mode?: components["schemas"]["ExamMode"];
            startedAt: components["schemas"]["Timestamp"];
            status: components["schemas"]["ExamStatus"];
            submittedAt?: components["schemas"]["Timestamp"];
            templateId: components["schemas"]["Id"];
        };
        ExamTemplate: {
            courseId: components["schemas"]["Id"];
            durationSec: number;
            /** @description Pass mark as a share of the maximum score (ADR-0045). */
            passRatio?: number;
            premium: boolean;
            questionCount: number;
            templateId: components["schemas"]["Id"];
            title: string;
        };
        ExamTemplateList: {
            items: components["schemas"]["ExamTemplate"][];
        };
        ExerciseDraw: {
            draw: components["schemas"]["Draw"];
            exerciseId: components["schemas"]["Id"];
            /** @description The question with the numbers of this draw. */
            stem: string;
        };
        ExerciseDrawList: {
            items: components["schemas"]["ExerciseDraw"][];
        };
        /** @enum {string} */
        GradingStatus: "COMPLETE" | "PARTIAL" | "GRADING_AI" | "PENDING_AI";
        Health: {
            module: string;
            /** @constant */
            status: "ok";
            /** @description Git SHA. */
            version: string;
        };
        /** @description Opaque entity ID (a ULID, optionally with a type prefix such as les_). */
        Id: string;
        /**
         * @description UNDETERMINED is returned only when the answer cannot be parsed (0 points). NOT_GRADED means the AI could not grade the answer after its retry window, or the symbolic check did not finish within its expiry window (7 days after submission); the item is left out of score and maxScore (ADR-0047).
         * @enum {string}
         */
        ItemStatus: "GRADED" | "PENDING_SYMBOLIC" | "GRADING_AI" | "PENDING_AI" | "NOT_GRADED" | "UNDETERMINED";
        /** @enum {string} */
        Locale: "en" | "sv";
        Mistake: components["schemas"]["Attempt"] & {
            /** @description The topics of the exercise. */
            topicIds: components["schemas"]["Id"][];
        };
        MistakePage: {
            items: components["schemas"]["Mistake"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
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
        StepFeedback: {
            awarded: number;
            comment?: string;
            maxScore: number;
            step: string;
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
        /** @description MAINTENANCE, TUTOR_BUSY or a *_UNAVAILABLE code. */
        ServiceUnavailable: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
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
        /** @description en or sv. The profile locale is the fallback. */
        AcceptLanguage: components["schemas"]["Locale"];
        AttemptId: components["schemas"]["Id"];
        /** @description Opaque cursor from a previous nextCursor. */
        Cursor: string;
        ExerciseId: components["schemas"]["Id"];
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
        /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKeyRequired: string;
        LessonId: components["schemas"]["Id"];
        Limit: number;
        QuestionId: components["schemas"]["Id"];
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
    listExamTemplates: {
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
            /** @description Exam templates */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamTemplateList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listExams: {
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
            /** @description Exam attempts */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    startExam: {
        parameters: {
            query?: never;
            header: {
                /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExamStart"];
            };
        };
        responses: {
            /** @description Exam started */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamStarted"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getExam: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attemptId: components["parameters"]["AttemptId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exam state */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamState"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    saveExamAnswer: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attemptId: components["parameters"]["AttemptId"];
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnswerSave"];
            };
        };
        responses: {
            204: components["responses"]["NoContent"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getExamResult: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attemptId: components["parameters"]["AttemptId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exam result */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamResult"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getExamReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attemptId: components["parameters"]["AttemptId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Solutions */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamReview"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    submitExam: {
        parameters: {
            query?: never;
            header: {
                /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path: {
                attemptId: components["parameters"]["AttemptId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Submitted. gradingStatus is PARTIAL while any item is pending */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExamSubmitted"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getExerciseAttempt: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                attemptId: components["parameters"]["AttemptId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Attempt state */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Attempt"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listExerciseDraws: {
        parameters: {
            query: {
                /** @description 1 to 50 exercise IDs, separated by commas. */
                ids: components["schemas"]["Id"][];
            };
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Draws */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExerciseDrawList"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listExerciseAttempts: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                exerciseId: components["parameters"]["ExerciseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Attempt history */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AttemptPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    submitExerciseAttempt: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                exerciseId: components["parameters"]["ExerciseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AttemptSubmission"];
            };
        };
        responses: {
            /** @description Graded synchronously */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AttemptGraded"];
                };
            };
            /** @description Grading continues asynchronously. Poll getExerciseAttempt */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AttemptPending"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["TooManyRequests"];
            503: components["responses"]["ServiceUnavailable"];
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
    listLatestLessonExerciseAttempts: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Latest attempts */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AttemptPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listMistakes: {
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
            /** @description Wrong attempts */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MistakePage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
