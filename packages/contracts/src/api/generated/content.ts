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
    "/v1/annotations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The caller's marks in the books of the library, last changed first
         * @description Without a filter all marks in all books. The server does not know the books, so an unknown ID gives an empty list. A mark that is changed during paging can be missing until the next load, so a mark that is not in the list is not therefore deleted.
         */
        get: operations["listAnnotations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/annotations/{annotationId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Make one of the caller's marks, change its colour, or save its comment
         * @description One request does one of the three; the shape of the body says which. The response is the whole mark as stored.
         *     Create: a repeat with the same place changes nothing and gives the mark as it is now. A second bookmark in a section gives the
         *     bookmark that is there, with its own `annotationId`. Colour: the last one wins, and the comment stays. Comment: `version` is the
         *     version the text was written on; an empty text removes the comment, and the colour stays.
         *     `404` when a colour or comment is sent for a mark the caller does not have. `409 CONFLICT` with `extra.reason`: `COMMENT_CHANGED`
         *     (the stored comment has another version and another text), `ID_USED` (the caller has another mark with this ID) or `MARK_LIMIT`
         *     (2,000 marks in this book or 20,000 in all books, `extra.limit`; `message` can be shown). A page shows these at once and does not retry
         *     them by itself. `400` also for a colour or a comment on a bookmark. No answer but the `200` ever holds a comment or a quote.
         *     An `Idempotency-Key` is ignored. A page sends the requests for one mark one after another: an old copy that arrives after a later
         *     change can bring back a deleted mark, a cleared comment or an older colour.
         */
        put: operations["putAnnotation"];
        post?: never;
        /**
         * Delete one of the caller's marks with its comment
         * @description `204` also when there is no such mark. `409 CONFLICT` with `extra.reason` `COMMENT_CHANGED` when the mark has a comment and
         *     `version` is missing or is not its version, so a comment that the student has not seen is not deleted.
         */
        delete: operations["deleteAnnotation"];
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
    "/v1/reading-positions/{bookId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The section the caller read last in a book */
        get: operations["getReadingPosition"];
        /**
         * Save the section the caller reads now. The last one wins
         * @description `409 CONFLICT` with `extra.reason` `POSITION_LIMIT` for a new book when the caller has a position in 200 books (`extra.limit`; `message` can be shown). A position that exists can always move.
         */
        put: operations["putReadingPosition"];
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
        /** @description A mark. The place, the quote and the colour of a bookmark are null and its comment is empty. */
        Annotation: {
            annotationId: components["schemas"]["AnnotationId"];
            bookId: components["schemas"]["BookId"];
            /** @enum {string|null} */
            colour: "important" | "unsure" | "learned" | null;
            /** @description Plain text of the student, never Markdown or HTML. Empty when there is none. */
            comment: string;
            edition: string;
            endBlock: string | null;
            endOffset: number | null;
            kind: components["schemas"]["AnnotationKind"];
            /** @description Plain text, never HTML. */
            quote: string | null;
            sectionId: components["schemas"]["BookId"];
            startBlock: string | null;
            startOffset: number | null;
            /** @description Of the comment only. Opaque, new for each saved text. Null when there is no comment. */
            version: string | null;
        };
        /** @enum {string} */
        AnnotationColour: "important" | "unsure" | "learned";
        AnnotationColourUpdate: {
            colour: components["schemas"]["AnnotationColour"];
        };
        AnnotationCommentUpdate: {
            /** @description Counted in Unicode code points. */
            comment: string;
            /** @description The version of the comment that the text was written on. Null when there was none. */
            version: string | null;
        };
        AnnotationId: string;
        /** @enum {string} */
        AnnotationKind: "highlight" | "bookmark";
        AnnotationPage: {
            items: components["schemas"]["Annotation"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        AnnotationUpdate: components["schemas"]["NewHighlight"] | components["schemas"]["NewBookmark"] | components["schemas"]["AnnotationColourUpdate"] | components["schemas"]["AnnotationCommentUpdate"];
        BilingualText: {
            en: string;
            sv: string;
        };
        /** @description The ID of a book, section or block of the library (docs/plans/library/format.md). Its form is checked, not that it exists. */
        BookId: string;
        /** @description A section of a book in the library (docs/plans/library/format.md). The form of the IDs is checked, not that the section exists. */
        BookSection: {
            bookId: string;
            sectionId: string;
            /** @description Number and title in the language of the book, as they were when the author chose the section. */
            title: string;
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
                /** @description Sections of the library that explain the topic. Absent when there are none. A section can be gone from its book: remove its link once book.json is read and does not list it, or cannot be read. */
                bookSections?: components["schemas"]["BookSection"][];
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
        /** @description One per student and section. */
        NewBookmark: {
            bookId: components["schemas"]["BookId"];
            edition: string;
            /** @enum {string} */
            kind: "bookmark";
            sectionId: components["schemas"]["BookId"];
        };
        /** @description A passage of the section. It can end in another block than it starts in. The page makes sure that the end comes after the start; the server checks that only within one block. */
        NewHighlight: {
            bookId: components["schemas"]["BookId"];
            colour: components["schemas"]["AnnotationColour"];
            edition: string;
            endBlock: components["schemas"]["BookId"];
            /** @description Characters (Unicode code points) of the end block up to the end of the mark. */
            endOffset: number;
            /** @enum {string} */
            kind: "highlight";
            /** @description The marked text, cut to its first 500 characters (Unicode code points). A formula is the one character U+FFFC. */
            quote: string;
            sectionId: components["schemas"]["BookId"];
            startBlock: components["schemas"]["BookId"];
            /** @description Characters (Unicode code points) of the block before the mark. A formula counts as one. */
            startOffset: number;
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
        ReadingPosition: {
            bookId: components["schemas"]["BookId"];
            /** @description Null when the student has not read in the book. */
            sectionId: string | null;
        };
        ReadingPositionUpdate: {
            sectionId: components["schemas"]["BookId"];
        };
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
        /** @description A ULID in capital letters that the page makes for a new mark. Another form is 404. */
        AnnotationId: components["schemas"]["AnnotationId"];
        /** @description Another form is 404. */
        BookId: components["schemas"]["BookId"];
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
    listAnnotations: {
        parameters: {
            query?: {
                bookId?: components["schemas"]["BookId"];
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                kind?: components["schemas"]["AnnotationKind"];
                limit?: components["parameters"]["Limit"];
                /** @description Only together with `bookId`. */
                sectionId?: components["schemas"]["BookId"];
            };
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Marks */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AnnotationPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putAnnotation: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                /** @description A ULID in capital letters that the page makes for a new mark. Another form is 404. */
                annotationId: components["parameters"]["AnnotationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnnotationUpdate"];
            };
        };
        responses: {
            /** @description The stored mark */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Annotation"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    deleteAnnotation: {
        parameters: {
            query?: {
                /** @description The `version` of the mark as the page shows it. Left out when it is null. */
                version?: string;
            };
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                /** @description A ULID in capital letters that the page makes for a new mark. Another form is 404. */
                annotationId: components["parameters"]["AnnotationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The mark is gone */
            204: {
                headers: {
                    "x-correlation-id": components["headers"]["CorrelationId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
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
    getReadingPosition: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                /** @description Another form is 404. */
                bookId: components["parameters"]["BookId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Reading position */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadingPosition"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putReadingPosition: {
        parameters: {
            query?: never;
            header?: {
                /** @description The `qmathUserId` that the page was made for. A check, never the identity. When it differs from `qm:uid` the answer is 401, so a tab left open from another account neither reads nor changes anything. */
                "x-qmath-page-owner"?: components["parameters"]["PageOwner"];
            };
            path: {
                /** @description Another form is 404. */
                bookId: components["parameters"]["BookId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReadingPositionUpdate"];
            };
        };
        responses: {
            /** @description Stored reading position */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadingPosition"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
