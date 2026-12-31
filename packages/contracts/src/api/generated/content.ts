// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/access": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Issue a signed premium-content cookie for /content/v1/premium/* scoped to the tier (24 h) */
        get: operations["getAccess"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/courses": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Fallback catalogue for a locale */
        get: operations["listCourses"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/courses/{courseId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Fallback outline with chapters, lessons and free/premium flags */
        get: operations["getCourseOutline"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/courses/{courseId}/lessons/{lessonId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** API fallback for the published lesson body */
        get: operations["getLesson"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/exercises": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Exercise stems and metadata by ID, no answers
         * @description In the order of `ids`. An exercise that is not published, or that is premium (itself or its lesson) while the caller
         *     has no premium entitlement, is left out.
         */
        get: operations["listExercises"];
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
    "/v1/lessons/{lessonId}/exercises": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Exercise stems and metadata, no answers */
        get: operations["listLessonExercises"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/notes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's notes and bookmarks in lessons, last changed first
         * @description Also of lessons that are unpublished or premium, as the note is the student's own. Of the lesson it holds only the title.
         */
        get: operations["listNotes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/notes/lessons/{lessonId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The caller's note and bookmark in a lesson. Empty when there is none */
        get: operations["getLessonNote"];
        /**
         * Save the caller's note in a lesson. An empty text removes it
         * @description `version` is the version the text was written on. `409 CONFLICT` when the stored note has another version and another text; the
         *     response never holds a note, so the client reads it again. A repeat of the same text changes nothing, so an `Idempotency-Key` is ignored.
         *     `404` when this would be the caller's first note or bookmark in the lesson and the lesson is not published.
         */
        put: operations["putLessonNote"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/notes/lessons/{lessonId}/bookmark": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Set or remove the caller's bookmark in a lesson
         * @description A repeat changes nothing, so an `Idempotency-Key` is ignored.
         *     `404` when this would be the caller's first note or bookmark in the lesson and the lesson is not published.
         */
        put: operations["putLessonBookmark"];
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
        /** Progress per course */
        get: operations["listProgress"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/progress/courses/{courseId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Per-lesson progress */
        get: operations["getCourseProgress"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/progress/lessons/{lessonId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Record lesson progress. The first completed emits lesson.completed */
        put: operations["putLessonProgress"];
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
        Catalog: {
            courses: components["schemas"]["CourseSummary"][];
            locale: components["schemas"]["Locale"];
        };
        Chapter: {
            chapterId: components["schemas"]["Id"];
            lessons: components["schemas"]["LessonSummary"][];
            title: string;
        };
        CourseLessonProgress: {
            courseId: components["schemas"]["Id"];
            lessons: components["schemas"]["LessonProgress"][];
        };
        CourseOutline: {
            chapters: components["schemas"]["Chapter"][];
            courseId: components["schemas"]["Id"];
            title: string;
        };
        CourseProgress: {
            courseId: components["schemas"]["Id"];
            lastActivityAt?: components["schemas"]["Timestamp"];
            lessonsCompleted: number;
            lessonsTotal: number;
        };
        CourseProgressList: {
            items: components["schemas"]["CourseProgress"][];
        };
        CourseSummary: {
            courseId: components["schemas"]["Id"];
            premium: boolean;
            summary?: string;
            title: string;
            /** @description The topics of the course that a published item uses (in either language), named in this locale, to show a topicId from adaptive by name. Absent in a file written before topics had names. */
            topics?: {
                /** @description Whether a free exercise on the topic is live in this locale, in a free live lesson of the course, so every student can open it. Absent in a file written before the field existed: then it is not known. */
                hasExercises?: boolean;
                title: string;
                topicId: components["schemas"]["Id"];
            }[];
        };
        Exercise: {
            exerciseId: components["schemas"]["Id"];
            /** @description Only when the answer is a matrix, a vector (one column) or a basis (a vector per column): its size. The answer is one string, with ; between cells and | between rows: 1;2|3;4 (ADR-0064). */
            grid?: {
                cols: number;
                rows: number;
            };
            /** @description Hints of the author in Markdown with LaTeX, to open one at a time before the answer. Absent when there are none. */
            hints?: string[];
            maxScore?: number;
            /** @description Answer options for multiple choice. */
            options?: string[];
            /** @description True when every attempt draws new numbers. Exams then gives the text, with the numbers of the caller: listExerciseDraws, or an attempt. */
            randomNumbers?: boolean;
            /** @description Markdown with LaTeX. Never carries the answer. Empty with `randomNumbers`. */
            stem: string;
            /** @description Question type, for example MC, TF, numeric, symbolic or free-text. */
            type: string;
        };
        ExerciseList: {
            items: components["schemas"]["Exercise"][];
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
        Lesson: {
            /** @description Sanitised Markdown with LaTeX. */
            body: string;
            courseId: components["schemas"]["Id"];
            lessonId: components["schemas"]["Id"];
            title: string;
            tutorMode?: string;
            version: number;
            widgets?: components["schemas"]["Widget"][];
        };
        LessonBookmarkUpdate: {
            bookmarked: boolean;
        };
        LessonNote: {
            bookmarked: boolean;
            lessonId: components["schemas"]["Id"];
            /** @description Plain text of the student, never Markdown or HTML. Empty when there is no note. */
            text: string;
            /** @description Opaque, new for each saved text. Null when there is no note. */
            version: string | null;
        };
        LessonNoteListItem: components["schemas"]["LessonNote"] & {
            courseId: components["schemas"]["Id"];
            courseTitle: string | null;
            /** @description Null while the lesson is not published in this language. */
            lessonTitle: string | null;
        };
        LessonNotePage: {
            items: components["schemas"]["LessonNoteListItem"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        LessonNoteUpdate: {
            text: string;
            /** @description The version the text was written on. */
            version: string | null;
        };
        LessonProgress: {
            lastSection?: string;
            lessonId: components["schemas"]["Id"];
            status: components["schemas"]["LessonStatus"];
            timeSpentSec: number;
            updatedAt: components["schemas"]["Timestamp"];
        };
        LessonProgressUpdate: {
            lastSection?: string;
            status: components["schemas"]["LessonStatus"];
            timeSpentSec?: number;
        };
        /** @enum {string} */
        LessonStatus: "started" | "completed";
        LessonSummary: {
            lessonId: components["schemas"]["Id"];
            premium: boolean;
            title: string;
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
        /**
         * Format: date-time
         * @description RFC 3339 UTC.
         */
        Timestamp: string;
        Widget: {
            type: string;
        } & {
            [key: string]: unknown;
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
        /** @description en or sv. The profile locale is the fallback. */
        AcceptLanguage: components["schemas"]["Locale"];
        CourseId: components["schemas"]["Id"];
        /** @description Opaque cursor from a previous nextCursor. */
        Cursor: string;
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
        LessonId: components["schemas"]["Id"];
        Limit: number;
        /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
        PageOwner: components["schemas"]["Id"];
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
    getAccess: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Signed cookies are set */
            204: {
                headers: {
                    /** @description Signed, HttpOnly premium-content cookie, verified by middleware before /content/v1/premium/* is served. */
                    "Set-Cookie"?: string;
                    "x-correlation-id": components["headers"]["CorrelationId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listCourses: {
        parameters: {
            query?: never;
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Course catalogue */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Catalog"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCourseOutline: {
        parameters: {
            query?: never;
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Course outline */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CourseOutline"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getLesson: {
        parameters: {
            query?: never;
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Published lesson */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Lesson"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listExercises: {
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
            /** @description The exercises the caller can open */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExerciseList"];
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
    listLessonExercises: {
        parameters: {
            query?: never;
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
            };
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exercises of the lesson */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExerciseList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listNotes: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: {
                /** @description en or sv. The profile locale is the fallback. */
                "Accept-Language"?: components["parameters"]["AcceptLanguage"];
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Notes and bookmarks */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LessonNotePage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getLessonNote: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Note and bookmark */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LessonNote"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putLessonNote: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LessonNoteUpdate"];
            };
        };
        responses: {
            /** @description Stored note and bookmark */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LessonNote"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putLessonBookmark: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LessonBookmarkUpdate"];
            };
        };
        responses: {
            /** @description Stored note and bookmark */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LessonNote"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listProgress: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Progress per course */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CourseProgressList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCourseProgress: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Per-lesson progress */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CourseLessonProgress"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putLessonProgress: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LessonProgressUpdate"];
            };
        };
        responses: {
            /** @description Stored progress */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LessonProgress"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
