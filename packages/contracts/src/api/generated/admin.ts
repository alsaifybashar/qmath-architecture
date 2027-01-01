// Generated from packages/contracts/openapi by `pnpm run openapi:generate`. Do not edit.

export interface paths {
    "/v1/ai/spend-cap": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Global cap, pools, tier quotas and per-user soft caps */
        get: operations["getAiSpendCap"];
        /** RB-08 override. Emits ai.cap.changed */
        put: operations["putAiSpendCap"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Query the AUDIT# index. The query itself is audited as audit.query */
        get: operations["queryAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/assets/upload-url": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Signed Storage upload URL valid 5 min. Content type and size are limited */
        post: operations["createAssetUploadUrl"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List courses in all states */
        get: operations["listCmsCourses"];
        put?: never;
        /** Create a course with bilingual title */
        post: operations["createCmsCourse"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Metadata and structure */
        get: operations["getCmsCourse"];
        /** Replace metadata and structure */
        put: operations["putCmsCourse"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/exam-questions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create an exam question and its examQuestion item in one transaction (ADR-0045) */
        post: operations["createExamQuestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/exam-templates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create an exam template and its examTemplate item in one transaction (ADR-0045) */
        post: operations["createCmsExamTemplate"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/exercises": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a practice exercise and its exercise item, linked to a lesson, in one transaction (ADR-0049) */
        post: operations["createExercise"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create the drafts of one course file in one transaction, all or nothing
         * @description Chapters and topics are matched by both names and created when neither name exists; any other shared name is a 400, also with the languages swapped. A file names at most 50 different topics. A lesson or exam template title, or a question text, that the course already has in either language, or that the file repeats, is a 409 whose `extra.existing[]` lists `{path, name}`. Nothing is submitted for review.
         */
        post: operations["importCmsFile"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/lessons": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a lesson */
        post: operations["createCmsLesson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/lessons/{lessonId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Rename or move a lesson */
        put: operations["updateCmsLesson"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The newest version of each item and locale of the course that still needs submit, approve or publish. Lessons first, then exercises, exam questions and exam templates; within an item, the lowest version first. */
        get: operations["listCmsReview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/topics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a topic of the course */
        post: operations["createCmsTopic"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/courses/{courseId}/topics/{topicId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Rename a topic */
        put: operations["updateCmsTopic"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/exam-templates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Exam templates in all states */
        get: operations["listCmsExamTemplates"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/exam-templates/{templateId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Versioned update of the template and of its examTemplate item versions at the same number (ADR-0045) */
        put: operations["updateCmsExamTemplate"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Any item: lesson, exercise, visualization, examQuestion or examTemplate */
        get: operations["getCmsItem"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/unpublish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Unpublish an item. Emits content.unpublished */
        post: operations["unpublishCmsItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Version history */
        get: operations["listCmsItemVersions"];
        put?: never;
        /** Save a new draft. The body is sanitised on write. examQuestion and exercise items return 409; their versions come from updateQuestion (ADR-0049) */
        post: operations["createCmsItemVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read a version (diffable) */
        get: operations["getCmsItemVersion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** review to approved. The reviewer must differ from the author, except while the author is the only active admin (ADR-0054). examQuestion and exercise items move both locales of the version together (ADR-0049). */
        post: operations["approveCmsItemVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}/preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Rendered preview payload */
        get: operations["previewCmsItemVersion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** approved to published. Asynchronous: content-admin-port queues a publish job. 409 when a question lacks its answer key or solution (ADR-0047). examQuestion and exercise items move both locales of the version together (ADR-0049). */
        post: operations["publishCmsItemVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** review to draft with comments. examQuestion and exercise items move both locales of the version together (ADR-0049). */
        post: operations["rejectCmsItemVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/items/{itemId}/versions/{version}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** draft to review. examQuestion and exercise items move both locales of the version together (ADR-0049). */
        post: operations["submitCmsItemVersion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/question-bank": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Questions with answer key, tolerance, units, symbolic form and AI rubric */
        get: operations["listQuestionBank"];
        put?: never;
        /**
         * Create a question without a course (deprecated, ADR-0045; use createExamQuestion or createExercise)
         * @deprecated
         */
        post: operations["createQuestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/question-bank/{questionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The latest version of one question */
        get: operations["getQuestion"];
        /** Versioned update of the question and of the versions of every item it backs (examQuestion, exercise) at the same number (ADR-0045, ADR-0049) */
        put: operations["updateQuestion"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/question-bank/{questionId}/exam-question": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Attach an existing question as an examQuestion item, copying topicIds and premium from the existing item. 409 when it already has one or has no item (ADR-0049) */
        post: operations["attachExamQuestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/cms/question-bank/{questionId}/exercise": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Attach an existing question as an exercise item in a lesson. 409 when it already has one or has no item (ADR-0049) */
        post: operations["attachExercise"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/costs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Month-to-date AWS cost by service, module and account plus AI spend against the cap */
        get: operations["getCosts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/flags": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Feature flags from admin.flags */
        get: operations["listFlags"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/flags/{flagKey}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Set and deploy a flag */
        put: operations["putFlag"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/gdpr/requests": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Trackers with per-module status and the stuck list */
        get: operations["listGdprRequests"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/gdpr/requests/{requestId}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Second-person approval. The approver must differ from the requester, except while there is one admin, when the requester may approve 24 h after creation (ADR-0048) */
        post: operations["approveGdprRequest"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/gdpr/requests/{requestId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel an erasure during the 7-day grace. Emits user.deletion.cancelled */
        post: operations["cancelGdprRequest"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/gdpr/requests/{requestId}/redrive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Re-emit to failed modules */
        post: operations["redriveGdprRequest"];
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
        /** Alarm states, p95, 5xx, DLQ depths, breaker states and availability SLI (cached 5 min) */
        get: operations["getAdminHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/jobs/{jobId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Long-operation status */
        get: operations["getJob"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/maintenance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Per-module maintenance state */
        get: operations["listMaintenance"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/maintenance/{module}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Set maintenance. Writes the module's maintenance flag in admin.flags and client.json */
        put: operations["putMaintenance"];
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
        /** Identity, groups and MFA method */
        get: operations["getAdminMe"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/ops/dlqs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Dead-letter queues with depths ({module}_events_dlq, {module}_config_dlq per ADR-0046, internal queues' DLQs) */
        get: operations["listDlqs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/ops/dlqs/{queue}/redrive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** StartMessageMoveTask */
        post: operations["redriveDlq"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/ops/event-replays": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Archive replay. Consumers skip side effects for replayed events */
        post: operations["replayEvents"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Search by email hash, userId or Stripe customer. Audited as account.search */
        get: operations["searchUsers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Overview without learning content. Audited as pii.view */
        get: operations["getUser"];
        put?: never;
        post?: never;
        /** GDPR erasure request. Pending until a second admin approves (or the requester after 24 h while there is one admin, ADR-0048) */
        delete: operations["requestUserErasure"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/billing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Subscription, source, Stripe status, invoices and charges read through Stripe. Audited as user.billing.view */
        get: operations["getUserBilling"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/complimentary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Grant premium until a date */
        post: operations["grantComplimentary"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/complimentary/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Revoke the user's live complimentary grants. Emits subscription.changed when no Stripe subscription keeps premium. 404 without a live grant */
        post: operations["revokeComplimentary"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/exports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** GDPR export on the user's behalf */
        post: operations["exportUserData"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/refunds": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Refund a charge. Emits refund.issued */
        post: operations["refundUser"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/reinstate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Re-enable the account. Emits user.reinstated */
        post: operations["reinstateUser"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/subscription/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel now or at period end */
        post: operations["cancelUserSubscription"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/users/{userId}/suspend": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Ban the auth user and revoke all sessions. Emits user.suspended */
        post: operations["suspendUser"];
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
        /** @enum {string} */
        AdminGroup: "admin-support" | "admin-finance" | "admin-super" | "cms-editor" | "cms-reviewer" | "auditor";
        /** @description Operational dashboard, cached 5 minutes. */
        AdminHealth: {
            /** @description Monthly availability SLI. */
            availabilitySli?: number;
            generatedAt: components["schemas"]["Timestamp"];
            modules: components["schemas"]["ModuleHealth"][];
        };
        AdminIdentity: {
            adminId: components["schemas"]["Id"];
            groups: components["schemas"]["AdminGroup"][];
            /** @enum {string} */
            mfaMethod: "totp" | "webauthn";
        };
        /** @description AI limits in admin.flags (`ai-limits`). The global cap must equal the sum of the pool caps (ADR-0035). */
        AiLimits: {
            globalCap: number;
            /**
             * @deprecated
             * @description Deprecated; use perUserSoftCaps. The paid-tier monthly spend soft cap in USD.
             */
            perUserSoftCap: number;
            /** @description Monthly spend soft cap per user in USD, by tier (ADR-0035 defaults free 0.30, paid 1.50). Takes precedence over perUserSoftCap. */
            perUserSoftCaps?: {
                free: number;
                paid: number;
            };
            pools: {
                [key: string]: number;
            };
            tierQuotas: {
                [key: string]: number;
            };
        };
        AssetUploadRequest: {
            /** @enum {string} */
            contentType: "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" | "audio/mpeg" | "video/mp4";
            fileName?: string;
            sizeBytes: number;
        };
        AssetUploadUrl: {
            assetKey: string;
            expiresAt: components["schemas"]["Timestamp"];
            /**
             * Format: uri
             * @description Signed Supabase Storage upload URL, valid 5 minutes.
             */
            uploadUrl: string;
        };
        AuditPage: {
            items: components["schemas"]["AuditRecord"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        AuditRecord: {
            action: string;
            actor: string;
            at: components["schemas"]["Timestamp"];
            auditId: components["schemas"]["Id"];
            correlationId?: string;
            /** @enum {string} */
            outcome?: "SUCCESS" | "FAILURE" | "UNKNOWN";
            /** @enum {string} */
            phase: "intent" | "outcome";
            target?: string;
        };
        BilingualText: {
            en: string;
            sv: string;
        };
        /** @description A section of a book in the library (docs/plans/library/format.md). The form of the IDs is checked, not that the section exists. */
        BookSection: {
            bookId: string;
            sectionId: string;
            /** @description Number and title in the language of the book, as they were when the author chose the section. */
            title: string;
        };
        Charge: {
            /** @description Minor unit. */
            amount: number;
            /** @description Minor unit. What has been refunded so far; amount minus this is what is left to refund. */
            amountRefunded: number;
            chargeId: string;
            createdAt: components["schemas"]["Timestamp"];
            /** @constant */
            currency: "SEK";
            /** @description True once amountRefunded reaches amount. */
            refunded: boolean;
        };
        CmsCourse: {
            chapters: {
                lessonIds: components["schemas"]["Id"][];
                title: components["schemas"]["BilingualText"];
            }[];
            courseId: components["schemas"]["Id"];
            description?: components["schemas"]["BilingualText"];
            /** @description Every lesson of the course in order, in a chapter or not. */
            lessons: {
                lessonId: components["schemas"]["Id"];
                title: components["schemas"]["BilingualText"];
            }[];
            premium: boolean;
            state: components["schemas"]["CmsState"];
            title: components["schemas"]["BilingualText"];
            /** @description The topics of the course, oldest first. topicIds of its exercises, exam questions and exam templates are taken from here. */
            topics: components["schemas"]["CmsTopic"][];
            updatedAt?: components["schemas"]["Timestamp"];
        };
        CmsCourseCreate: {
            /** @description Ordered chapters and the lessons in each. Within a chapter, students see the lessons in the order of `CmsCourse.lessons`. */
            chapters?: {
                lessonIds: components["schemas"]["Id"][];
                title: components["schemas"]["BilingualText"];
            }[];
            description?: components["schemas"]["BilingualText"];
            expectedUpdatedAt?: components["schemas"]["CmsExpectedUpdatedAt"];
            premium?: boolean;
            title: components["schemas"]["BilingualText"];
        };
        CmsCoursePage: {
            items: components["schemas"]["CmsCourse"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        CmsExamTemplate: {
            courseId: components["schemas"]["Id"];
            durationSec: number;
            passRatio: number;
            premium: boolean;
            questionCount: number;
            selection?: components["schemas"]["ExamSelection"];
            templateId: components["schemas"]["Id"];
            title: components["schemas"]["BilingualText"];
            updatedAt?: components["schemas"]["Timestamp"];
            version: number;
        };
        CmsExamTemplatePage: {
            items: components["schemas"]["CmsExamTemplate"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        CmsExamTemplateWrite: {
            /** @description The server currently refuses more than 14400 (4 h; exams.templates limit, maintainer decision 2026-12-20). */
            durationSec: number;
            /** @description Pass when the score is at least passRatio × maxScore (ADR-0045); AI scores count, NOT_GRADED items are left out (ADR-0047). */
            passRatio: number;
            premium?: boolean;
            questionCount: number;
            selection?: components["schemas"]["ExamSelection"];
            title: components["schemas"]["BilingualText"];
        };
        /**
         * Format: date-time
         * @description The `CmsCourse.updatedAt` the change was made from. When the course has changed since, nothing is saved and the answer is `409 CONFLICT`. Absent, there is no check. Ignored when a course is created.
         */
        CmsExpectedUpdatedAt: string;
        /** @description One course file by names instead of IDs. It holds a list of topics, a lesson, exam questions or an exam template, or several of these; exercises need the lesson. */
        CmsImport: {
            examQuestions?: components["schemas"]["CmsImportQuestion"][];
            /** @description Draws every question type except aiGraded. */
            examTemplate?: {
                durationSec: number;
                passRatio: number;
                questionCount: number;
                title: components["schemas"]["CmsImportName"];
                /** @description The whole course when absent or empty. */
                topics?: components["schemas"]["CmsImportName"][];
            };
            /** @description The lesson's exercises, in order. */
            exercises?: components["schemas"]["CmsImportExercise"][];
            lesson?: {
                chapter?: components["schemas"]["CmsImportName"];
                title: components["schemas"]["CmsImportName"];
                versions: {
                    en: components["schemas"]["CmsImportVersion"];
                    sv: components["schemas"]["CmsImportVersion"];
                };
            };
            /** @description Topics and the earlier ones they build on, in any order. New names create topics. `buildsOn` replaces the links of its topic at once; an entry without it leaves them as they are. */
            topics?: {
                buildsOn?: components["schemas"]["CmsImportName"][];
                title: components["schemas"]["CmsImportName"];
            }[];
        };
        /** @description As CmsImportQuestion, with the level of the exercise and topic names for `topicIds`. aiGraded is refused. At most 10 questions of a file have `variables`, exercises and exam questions together. */
        CmsImportExercise: {
            /** @description As QuestionWrite.answerKey. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            difficulty?: components["schemas"]["ExerciseDifficulty"];
            hints?: components["schemas"]["QuestionHints"];
            options?: string[];
            solution?: components["schemas"]["QuestionSolution"];
            /** @description Not blank. */
            stem: components["schemas"]["BilingualText"];
            tolerance?: number;
            topics: components["schemas"]["CmsImportName"][];
            /** @enum {string} */
            type: "mc" | "tf" | "numeric" | "symbolic";
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            variables?: components["schemas"]["QuestionVariables"];
        };
        /** @description A name in both languages. Surrounding spaces are removed. */
        CmsImportName: {
            en: string;
            sv: string;
        };
        /** @description As QuestionWrite, with topic names for `topicIds`. aiGraded is refused. At most 10 questions of a file have `variables`, exercises and exam questions together. */
        CmsImportQuestion: {
            /** @description As QuestionWrite.answerKey. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            hints?: components["schemas"]["QuestionHints"];
            options?: string[];
            solution?: components["schemas"]["QuestionSolution"];
            /** @description Not blank. */
            stem: components["schemas"]["BilingualText"];
            tolerance?: number;
            topics: components["schemas"]["CmsImportName"][];
            /** @enum {string} */
            type: "mc" | "tf" | "numeric" | "symbolic";
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            variables?: components["schemas"]["QuestionVariables"];
        };
        /** @description What one import created. */
        CmsImportResult: {
            examQuestions: number;
            examTemplateId?: components["schemas"]["Id"];
            exercises: number;
            /** @description The new lesson: version 1 is Swedish, version 2 English. */
            lessonId?: components["schemas"]["Id"];
            newChapter?: components["schemas"]["CmsImportName"];
            newTopics: components["schemas"]["CmsTopic"][];
        };
        CmsImportVersion: {
            body: string;
            widgets?: {
                [key: string]: unknown;
            }[];
        };
        CmsItem: {
            courseId?: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            itemType: components["schemas"]["CmsItemType"];
            latestVersion?: number;
            /** @description exercise items: the lesson of the latest version (ADR-0049). */
            lessonId?: components["schemas"]["Id"];
            /** @description exercise items: order among the lesson's exercises (ADR-0049). */
            position?: number;
            publishedVersion?: number;
            /** @description GET of one item only: its latest publish. */
            publishJob?: components["schemas"]["CmsPublishJob"];
            /** @description examQuestion and exercise items: the question that backs the item (ADR-0049). */
            questionId?: components["schemas"]["Id"];
            state: components["schemas"]["CmsState"];
            title?: components["schemas"]["BilingualText"];
        };
        /** @enum {string} */
        CmsItemType: "lesson" | "exercise" | "visualization" | "examQuestion" | "examTemplate";
        CmsLessonCreate: {
            chapterIndex?: number;
            expectedUpdatedAt?: components["schemas"]["CmsExpectedUpdatedAt"];
            premium?: boolean;
            title: components["schemas"]["BilingualText"];
        };
        CmsLessonUpdate: {
            /** @description The lesson's new place among the course's lessons, from 0; the others are renumbered. A place past the end is the last. Unchanged when absent. */
            position?: number;
            title: components["schemas"]["BilingualText"];
        };
        CmsPreview: {
            /** @description Sanitised rendered payload. */
            html: string;
            itemId: components["schemas"]["Id"];
            version: number;
            widgets?: {
                [key: string]: unknown;
            }[];
        };
        CmsPublishJob: {
            /** @description failed only: the publisher error code, such as PUBLISH_ERROR or CONTEXT_PACK_TOO_LARGE. */
            error?: string;
            /** @enum {string} */
            status: "queued" | "running" | "succeeded" | "failed";
            version: number;
        };
        CmsRejectRequest: {
            comments: string;
        };
        CmsReviewEntry: {
            authorId?: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            itemType: components["schemas"]["CmsItemType"];
            /** @description The locales this version holds; a workflow step moves them together. */
            locales: components["schemas"]["Locale"][];
            /** @description The latest publish of this version. */
            publishJob?: components["schemas"]["CmsPublishJob"];
            /** @description exercise and examQuestion only: the question to check before approving. */
            questionId?: components["schemas"]["Id"];
            state: components["schemas"]["CmsState"];
            /** @description The item title, or the start of the question. */
            title?: components["schemas"]["BilingualText"];
            version: number;
        };
        CmsReviewPage: {
            items: components["schemas"]["CmsReviewEntry"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @enum {string} */
        CmsState: "draft" | "review" | "approved" | "published" | "unpublished";
        CmsTopic: {
            /** @description The sections of the library that explain the topic. */
            bookSections?: components["schemas"]["BookSection"][];
            /** @description The earlier topics of the course that this one builds on. */
            buildsOn?: components["schemas"]["Id"][];
            title: components["schemas"]["BilingualText"];
            topicId: components["schemas"]["Id"];
        };
        CmsTopicWrite: {
            /** @description Sections of the library that explain the topic, each once. They count at once: the catalogue is written again. When absent, a new topic has none and a saved one keeps its own; an empty list removes them. */
            bookSections?: components["schemas"]["BookSection"][];
            /** @description Earlier topics of the same course, without a cycle. They count at once. When absent, a new topic has none and a saved one keeps its own; an empty list removes them. */
            buildsOn?: components["schemas"]["Id"][];
            /** @description 1 to 200 characters in each language. */
            title: components["schemas"]["BilingualText"];
        };
        CmsVersion: {
            authorId?: components["schemas"]["Id"];
            body: string;
            changeNote?: string;
            createdAt: components["schemas"]["Timestamp"];
            itemId: components["schemas"]["Id"];
            locale: components["schemas"]["Locale"];
            state: components["schemas"]["CmsState"];
            /** @enum {string} */
            tutorMode?: "hint" | "socratic" | "full" | "off";
            version: number;
            widgets?: {
                [key: string]: unknown;
            }[];
        };
        CmsVersionCreate: {
            /** @description Markdown with LaTeX. Sanitised on write. */
            body: string;
            changeNote: string;
            locale: components["schemas"]["Locale"];
            /** @enum {string} */
            tutorMode?: "hint" | "socratic" | "full" | "off";
            widgets?: {
                [key: string]: unknown;
            }[];
        };
        CmsVersionPage: {
            items: components["schemas"]["CmsVersion"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        ComplimentaryRequest: {
            reason: string;
            /** @description In the future and at most 12 months ahead, else 400 VALIDATION_FAILED. */
            until: components["schemas"]["Timestamp"];
        };
        ComplimentaryRevokeRequest: {
            reason: string;
        };
        CostLine: {
            /** @description USD month to date. */
            amount: number;
            key: string;
        };
        Costs: {
            aiSpend: {
                cap: number;
                spent: number;
            };
            byAccount: components["schemas"]["CostLine"][];
            byModule: components["schemas"]["CostLine"][];
            byService: components["schemas"]["CostLine"][];
            snapshotAt?: components["schemas"]["Timestamp"];
        };
        DlqList: {
            items: {
                depth: number;
                module?: components["schemas"]["ModuleName"];
                queue: string;
            }[];
        };
        ErasureRequested: {
            requestId: components["schemas"]["Id"];
            /** @enum {string} */
            status: "PENDING_APPROVAL";
        };
        EventReplayRequest: {
            from: components["schemas"]["Timestamp"];
            ruleArns: string[];
            to: components["schemas"]["Timestamp"];
        };
        /** @description QuestionWrite plus the item fields (ADR-0045). */
        ExamQuestionCreate: {
            /** @description Type specific key: option IDs, boolean, number or symbolic expression. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            hints?: components["schemas"]["QuestionHints"];
            /** @description Multiple-choice options, the same in both locales; each may contain inline maths (Markdown with LaTeX) and is also its option ID, so answerKey lists exactly one of them (a student picks one). Required for mc, 400 for any other type. */
            options?: string[];
            premium?: boolean;
            /** @description AI rubric with a point cap per step. */
            rubric?: {
                maxPoints: number;
                step: string;
            }[];
            solution?: components["schemas"]["QuestionSolution"];
            stem: components["schemas"]["BilingualText"];
            symbolicForm?: string;
            tolerance?: number;
            /** @description Topics of the course; 400 for any other ID. */
            topicIds: components["schemas"]["Id"][];
            type: components["schemas"]["QuestionType"];
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            variables?: components["schemas"]["QuestionVariables"];
        };
        /** @description Which published questions of the course may be drawn. Empty means all of them. */
        ExamSelection: {
            /** @description Topics of the course; 400 for any other ID. The whole course when absent or empty. */
            topicIds?: components["schemas"]["Id"][];
            types?: components["schemas"]["QuestionType"][];
        };
        /** @description Attach an existing question as an exercise; topicIds and premium are copied from the existing item (ADR-0049). */
        ExerciseAttach: {
            /** @description A lesson item of the course of the question, else 400 VALIDATION_FAILED. */
            lessonId: components["schemas"]["Id"];
            /** @description Order among the lesson's exercises. Default: after the last one. */
            position?: number;
        };
        /** @description QuestionWrite plus the item fields and the lesson link (ADR-0049). */
        ExerciseCreate: {
            /** @description Type specific key: option IDs, boolean, number or symbolic expression. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            difficulty?: components["schemas"]["ExerciseDifficulty"];
            hints?: components["schemas"]["QuestionHints"];
            /** @description A lesson item of the same course, else 400 VALIDATION_FAILED; kept in every item version. */
            lessonId: components["schemas"]["Id"];
            /** @description Multiple-choice options, the same in both locales; each may contain inline maths (Markdown with LaTeX) and is also its option ID, so answerKey lists exactly one of them (a student picks one). Required for mc, 400 for any other type. */
            options?: string[];
            /** @description Order among the lesson's exercises. Default: after the last one. */
            position?: number;
            premium?: boolean;
            /** @description AI rubric with a point cap per step. */
            rubric?: {
                maxPoints: number;
                step: string;
            }[];
            solution?: components["schemas"]["QuestionSolution"];
            stem: components["schemas"]["BilingualText"];
            symbolicForm?: string;
            tolerance?: number;
            /** @description Topics of the course; 400 for any other ID. Default: the lesson's topics; 400 when both are empty. */
            topicIds?: components["schemas"]["Id"][];
            type: components["schemas"]["QuestionType"];
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            variables?: components["schemas"]["QuestionVariables"];
        };
        /**
         * @description The level of an exercise, the same in both languages. Absent counts as medium. Only for an exercise (400 for an exam question that has an item), and never returned to students.
         * @enum {string}
         */
        ExerciseDifficulty: "easy" | "medium" | "hard";
        Flag: {
            enabled: boolean;
            flagKey: string;
            updatedAt?: components["schemas"]["Timestamp"];
        };
        FlagList: {
            items: components["schemas"]["Flag"][];
        };
        FlagWrite: {
            enabled: boolean;
        };
        GdprModuleStatus: {
            module: components["schemas"]["ModuleName"];
            /** @enum {string} */
            status: "PENDING" | "DONE" | "FAILED";
        };
        GdprRequest: {
            executeAt?: components["schemas"]["Timestamp"];
            /** @enum {string} */
            kind: "erasure" | "export";
            modules: components["schemas"]["GdprModuleStatus"][];
            requestedAt: components["schemas"]["Timestamp"];
            requestId: components["schemas"]["Id"];
            /** @enum {string} */
            status: "PENDING_APPROVAL" | "GRACE" | "EXECUTING" | "COMPLETED" | "CANCELLED" | "STUCK";
            stuck?: boolean;
            userId: components["schemas"]["Id"];
        };
        GdprRequestPage: {
            items: components["schemas"]["GdprRequest"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Opaque entity ID (a ULID, optionally with a type prefix such as les_). */
        Id: string;
        Invoice: {
            /** @description Minor unit. */
            amount: number;
            createdAt: components["schemas"]["Timestamp"];
            /** @constant */
            currency: "SEK";
            invoiceId: string;
            status: string;
        };
        Job: {
            error?: string;
            finishedAt?: components["schemas"]["Timestamp"];
            jobId: components["schemas"]["Id"];
            /** @enum {string} */
            kind: "publish" | "replay" | "redrive" | "export";
            result?: {
                [key: string]: unknown;
            };
            startedAt?: components["schemas"]["Timestamp"];
            /** @enum {string} */
            status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED";
        };
        JobAccepted: {
            jobId: components["schemas"]["Ulid"];
        };
        /** @enum {string} */
        Locale: "en" | "sv";
        MaintenanceList: {
            items: components["schemas"]["MaintenanceState"][];
        };
        MaintenanceState: {
            enabled: boolean;
            message_en?: string;
            message_sv?: string;
            module: components["schemas"]["ModuleName"];
            until?: components["schemas"]["Timestamp"];
        };
        MaintenanceWrite: {
            enabled: boolean;
            message_en?: string;
            message_sv?: string;
            until?: components["schemas"]["Timestamp"];
        };
        ModuleHealth: {
            /** @enum {string} */
            alarmState: "OK" | "ALARM" | "INSUFFICIENT_DATA";
            /** @enum {string} */
            breakerState?: "closed" | "open" | "half_open";
            dlqDepth?: number;
            errors5xx?: number;
            module: components["schemas"]["ModuleName"];
            p95Ms?: number;
        };
        /** @enum {string} */
        ModuleName: "profile" | "content" | "exams" | "tutor" | "analytics" | "adaptive" | "planner" | "notifications" | "gamification" | "billing" | "admin";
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
        Question: {
            /** @description Type specific key: option IDs, boolean, number or symbolic expression. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            /** @description The course of its items; absent for a question without an item. */
            courseId?: components["schemas"]["Id"];
            difficulty?: components["schemas"]["ExerciseDifficulty"];
            hints?: components["schemas"]["QuestionHints"];
            /** @description The items this question backs, at most one per type (ADR-0049). */
            items?: {
                itemId: components["schemas"]["Id"];
                /** @enum {string} */
                itemType: "exercise" | "examQuestion";
            }[];
            options?: string[];
            questionId: components["schemas"]["Id"];
            rubric?: {
                [key: string]: unknown;
            }[];
            solution?: components["schemas"]["QuestionSolution"];
            stem: components["schemas"]["BilingualText"];
            symbolicForm?: string;
            tolerance?: number;
            /** @description The topics of its items; absent for a question without an item. */
            topicIds?: components["schemas"]["Id"][];
            type: components["schemas"]["QuestionType"];
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            updatedAt?: components["schemas"]["Timestamp"];
            variables?: components["schemas"]["QuestionVariables"];
            version: number;
        };
        /** @description When an answer to a symbolic question equals the key (ADR-0064); without one, when it has the same value. As secret as the key. `antiderivative`: the same slope in `variable`, and a free constant. `matrix`: the same size, and equal cells. `basis`: as many columns, and the same span. A matrix or basis key is one string, `1;2|3;4`, of at most 5 rows and 5 columns. 400 for any other type, with a tolerance, units or a symbolic form, for a key that does not fit, and for matrix or basis with `variables`. */
        QuestionAnswerRule: {
            /** @enum {string} */
            kind: "antiderivative" | "matrix" | "basis";
            /** @description Required for antiderivative, 400 for the others. */
            variable?: string;
        };
        /** @description Hints in Markdown with LaTeX, in the order in which a student opens them. Only an exercise shows them. Never blank, and 400 for {{...}}, also in a question with `variables`. */
        QuestionHints: {
            en: string;
            sv: string;
        }[];
        QuestionPage: {
            items: components["schemas"]["Question"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        /** @description Step-by-step solution in Markdown with LaTeX, per locale. Optional on save; publishing needs it in both locales (409 CONFLICT, ADR-0047). Part of the private grading pack, shown to students only on review. */
        QuestionSolution: {
            en: string;
            sv: string;
        };
        /** @enum {string} */
        QuestionType: "mc" | "tf" | "numeric" | "symbolic" | "aiGraded";
        /** @description Wrong answers that the author expects, each with the feedback a student gets for it (ADR-0064). The first one that the answer equals counts. As secret as the key. For mc, numeric and symbolic; 400 with `variables`. */
        QuestionTypicalErrors: {
            /** @description mc: a wrong option. numeric: a number in the unit of the question. symbolic: a formula of at most 500 characters, for a matrix or basis in the form of the key. */
            answer: unknown;
            /** @description Markdown with LaTeX. Never blank, and 400 for {{...}}. */
            feedback: {
                en: string;
                sv: string;
            };
        }[];
        /** @description The random numbers of a numeric or symbolic question (README §5.3): each is min, min + step, ... up to max, without the excluded values. Texts then hold {{expression}} and answerKey is an expression in the names, as text also for numeric. 1 to 10 numbers and at most 10,000 combinations; 400 for a definition that some numbers would break, and for any other type. */
        QuestionVariables: {
            exclude?: number[];
            max: number;
            min: number;
            /** @description 1 to 20 letters, not a function or constant. */
            name: string;
            step: number;
        }[];
        QuestionWrite: {
            /** @description Type specific key: option IDs, boolean, number or symbolic expression. */
            answerKey: unknown;
            answerRule?: components["schemas"]["QuestionAnswerRule"];
            difficulty?: components["schemas"]["ExerciseDifficulty"];
            hints?: components["schemas"]["QuestionHints"];
            /** @description Moves the exercise item to another lesson of the same course with this version; 400 without an exercise item (ADR-0049). */
            lessonId?: components["schemas"]["Id"];
            /** @description Multiple-choice options, the same in both locales; each may contain inline maths (Markdown with LaTeX) and is also its option ID, so answerKey lists exactly one of them (a student picks one). Required for mc, 400 for any other type. */
            options?: string[];
            /** @description Reorders the exercise item among its lesson's exercises: at once when sent alone, with lessonId when both are sent; 400 without an exercise item (ADR-0049). */
            position?: number;
            /** @description Applies to every item of the question (ADR-0045, ADR-0049); 400 for a question without an item. */
            premium?: boolean;
            /** @description AI rubric with a point cap per step. */
            rubric?: {
                maxPoints: number;
                step: string;
            }[];
            solution?: components["schemas"]["QuestionSolution"];
            stem: components["schemas"]["BilingualText"];
            symbolicForm?: string;
            tolerance?: number;
            /** @description Topics of the course; 400 for any other ID. Applies to every item of the question (ADR-0045, ADR-0049); 400 for a question without an item. */
            topicIds?: components["schemas"]["Id"][];
            type: components["schemas"]["QuestionType"];
            typicalErrors?: components["schemas"]["QuestionTypicalErrors"];
            units?: string;
            variables?: components["schemas"]["QuestionVariables"];
        };
        ReasonRequest: {
            /** @description Operator justification, recorded in the audit log. */
            reason: string;
        };
        Refund: {
            amount: number;
            chargeId: string;
            /** @constant */
            currency: "SEK";
            refundId: string;
        };
        RefundRequest: {
            /** @description Minor unit. Omit for a full refund. */
            amount?: number;
            chargeId: string;
            reason: string;
        };
        SubscriptionCancelRequest: {
            /** @enum {string} */
            at: "now" | "period_end";
            /** @description Kept in the audit row only. */
            reason?: string;
        };
        SubscriptionState: {
            cancelAtPeriodEnd: boolean;
            complimentaryUntil?: components["schemas"]["Timestamp"];
            currentPeriodEnd?: components["schemas"]["Timestamp"] | null;
            status: string;
            /** @enum {string} */
            tier: "free" | "premium";
        };
        /**
         * Format: date-time
         * @description RFC 3339 UTC.
         */
        Timestamp: string;
        Ulid: string;
        UserBilling: {
            charges: components["schemas"]["Charge"][];
            invoices: components["schemas"]["Invoice"][];
            /**
             * @description What grants the effective tier.
             * @enum {string}
             */
            source: "stripe" | "complimentary" | "none";
            /** @description Status of the newest Stripe subscription, null when the user never subscribed. */
            stripeStatus: string | null;
            subscription: components["schemas"]["SubscriptionState"];
        };
        UserExportAccepted: {
            exportRequestId: components["schemas"]["Id"];
            jobId: components["schemas"]["Id"];
        };
        /** @description Account overview without learning content. */
        UserOverview: {
            createdAt: components["schemas"]["Timestamp"];
            flags?: string[];
            lastActiveAt?: components["schemas"]["Timestamp"];
            locale: components["schemas"]["Locale"];
            /** @enum {string} */
            status: "active" | "suspended" | "erasure_pending" | "deleted";
            /** @enum {string} */
            tier: "free" | "premium";
            userId: components["schemas"]["Id"];
        };
        UserSearchPage: {
            items: components["schemas"]["UserSummary"][];
            nextCursor: components["schemas"]["NextCursor"];
        };
        UserSummary: {
            /** @enum {string} */
            status: "active" | "suspended" | "erasure_pending" | "deleted";
            /** @enum {string} */
            tier: "free" | "premium";
            userId: components["schemas"]["Id"];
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
        /** @description Accepted. Poll GET /v1/jobs/{jobId} on the admin API. */
        JobAccepted: {
            headers: {
                "x-correlation-id": components["headers"]["CorrelationId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["JobAccepted"];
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
        CourseId: components["schemas"]["Id"];
        /** @description Opaque cursor from a previous nextCursor. */
        Cursor: string;
        FlagKey: string;
        /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKey: string;
        /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
        IdempotencyKeyRequired: string;
        ItemId: components["schemas"]["Id"];
        JobId: components["schemas"]["Id"];
        LessonId: components["schemas"]["Id"];
        Limit: number;
        ModuleName: components["schemas"]["ModuleName"];
        QuestionId: components["schemas"]["Id"];
        QueueName: string;
        RequestId: components["schemas"]["Id"];
        TemplateId: components["schemas"]["Id"];
        TopicId: components["schemas"]["Id"];
        UserId: components["schemas"]["Id"];
        Version: number;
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
    getAiSpendCap: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["AiLimits"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putAiSpendCap: {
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
                "application/json": components["schemas"]["AiLimits"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AiLimits"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    queryAudit: {
        parameters: {
            query?: {
                action?: string;
                actor?: string;
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                from?: components["schemas"]["Timestamp"];
                limit?: components["parameters"]["Limit"];
                target?: string;
                to?: components["schemas"]["Timestamp"];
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
                    "application/json": components["schemas"]["AuditPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createAssetUploadUrl: {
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
                "application/json": components["schemas"]["AssetUploadRequest"];
            };
        };
        responses: {
            /** @description Upload URL issued */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssetUploadUrl"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listCmsCourses: {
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
                    "application/json": components["schemas"]["CmsCoursePage"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createCmsCourse: {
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
                "application/json": components["schemas"]["CmsCourseCreate"];
            };
        };
        responses: {
            /** @description Course created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsCourse"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCmsCourse: {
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
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsCourse"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putCmsCourse: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsCourseCreate"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsCourse"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createExamQuestion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExamQuestionCreate"];
            };
        };
        responses: {
            /** @description Exam question created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Question"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createCmsExamTemplate: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsExamTemplateWrite"];
            };
        };
        responses: {
            /** @description Exam template created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsExamTemplate"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createExercise: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExerciseCreate"];
            };
        };
        responses: {
            /** @description Exercise created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Question"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    importCmsFile: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsImport"];
            };
        };
        responses: {
            /** @description Drafts created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsImportResult"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createCmsLesson: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsLessonCreate"];
            };
        };
        responses: {
            /** @description Lesson created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updateCmsLesson: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
                lessonId: components["parameters"]["LessonId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsLessonUpdate"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listCmsReview: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
                /** @description Only versions whose next step is this one. */
                step?: "submit" | "approve" | "publish";
                /** @description Exactly these versions, each `itemId.version`, in any state, to follow a publish. */
                versions?: string[];
            };
            header?: never;
            path: {
                courseId: components["parameters"]["CourseId"];
            };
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
                    "application/json": components["schemas"]["CmsReviewPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createCmsTopic: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsTopicWrite"];
            };
        };
        responses: {
            /** @description Success */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsTopic"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updateCmsTopic: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                courseId: components["parameters"]["CourseId"];
                topicId: components["parameters"]["TopicId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsTopicWrite"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsTopic"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listCmsExamTemplates: {
        parameters: {
            query?: {
                courseId?: components["schemas"]["Id"];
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
                    "application/json": components["schemas"]["CmsExamTemplatePage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updateCmsExamTemplate: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                templateId: components["parameters"]["TemplateId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsExamTemplateWrite"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsExamTemplate"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCmsItem: {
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
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    unpublishCmsItem: {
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
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listCmsItemVersions: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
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
                    "application/json": components["schemas"]["CmsVersionPage"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createCmsItemVersion: {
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
                "application/json": components["schemas"]["CmsVersionCreate"];
            };
        };
        responses: {
            /** @description Draft saved */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsVersion"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCmsItemVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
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
                    "application/json": components["schemas"]["CmsVersion"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    approveCmsItemVersion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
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
                    "application/json": components["schemas"]["CmsVersion"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    previewCmsItemVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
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
                    "application/json": components["schemas"]["CmsPreview"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    publishCmsItemVersion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["JobAccepted"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    rejectCmsItemVersion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CmsRejectRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsVersion"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    submitCmsItemVersion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
                version: components["parameters"]["Version"];
            };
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
                    "application/json": components["schemas"]["CmsVersion"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listQuestionBank: {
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
                    "application/json": components["schemas"]["QuestionPage"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    createQuestion: {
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
                "application/json": components["schemas"]["QuestionWrite"];
            };
        };
        responses: {
            /** @description Question created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Question"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getQuestion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                questionId: components["parameters"]["QuestionId"];
            };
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
                    "application/json": components["schemas"]["Question"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    updateQuestion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["QuestionWrite"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Question"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    attachExamQuestion: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Item created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    attachExercise: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExerciseAttach"];
            };
        };
        responses: {
            /** @description Item created */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CmsItem"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getCosts: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["Costs"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listFlags: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["FlagList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putFlag: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                flagKey: components["parameters"]["FlagKey"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["FlagWrite"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Flag"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listGdprRequests: {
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
                    "application/json": components["schemas"]["GdprRequestPage"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    approveGdprRequest: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                requestId: components["parameters"]["RequestId"];
            };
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
                    "application/json": components["schemas"]["GdprRequest"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    cancelGdprRequest: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                requestId: components["parameters"]["RequestId"];
            };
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
                    "application/json": components["schemas"]["GdprRequest"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    redriveGdprRequest: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                requestId: components["parameters"]["RequestId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["JobAccepted"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getAdminHealth: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["AdminHealth"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getJob: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                jobId: components["parameters"]["JobId"];
            };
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
                    "application/json": components["schemas"]["Job"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listMaintenance: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["MaintenanceList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    putMaintenance: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                module: components["parameters"]["ModuleName"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MaintenanceWrite"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MaintenanceState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getAdminMe: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["AdminIdentity"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    listDlqs: {
        parameters: {
            query?: never;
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
                    "application/json": components["schemas"]["DlqList"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    redriveDlq: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                queue: components["parameters"]["QueueName"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["JobAccepted"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    replayEvents: {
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
                "application/json": components["schemas"]["EventReplayRequest"];
            };
        };
        responses: {
            202: components["responses"]["JobAccepted"];
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    searchUsers: {
        parameters: {
            query: {
                /** @description Opaque cursor from a previous nextCursor. */
                cursor?: components["parameters"]["Cursor"];
                limit?: components["parameters"]["Limit"];
                q: string;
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
                    "application/json": components["schemas"]["UserSearchPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getUser: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                userId: components["parameters"]["UserId"];
            };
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
                    "application/json": components["schemas"]["UserOverview"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    requestUserErasure: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description Erasure requested and pending approval */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErasureRequested"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    getUserBilling: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                userId: components["parameters"]["UserId"];
            };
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
                    "application/json": components["schemas"]["UserBilling"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    grantComplimentary: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ComplimentaryRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubscriptionState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    revokeComplimentary: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ComplimentaryRevokeRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubscriptionState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    exportUserData: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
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
                    "application/json": components["schemas"]["UserExportAccepted"];
                };
            };
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    refundUser: {
        parameters: {
            query?: never;
            header: {
                /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RefundRequest"];
            };
        };
        responses: {
            /** @description Refund issued */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Refund"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    reinstateUser: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserOverview"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    cancelUserSubscription: {
        parameters: {
            query?: never;
            header: {
                /** @description UUID or ULID. Stored 24 h (30 d for Stripe operations). The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key": components["parameters"]["IdempotencyKeyRequired"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SubscriptionCancelRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubscriptionState"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
    suspendUser: {
        parameters: {
            query?: never;
            header?: {
                /** @description UUID or ULID. Stored 24 h. The same key with a different body returns 409 IDEMPOTENCY_KEY_REUSED. */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                userId: components["parameters"]["UserId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description Success */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserOverview"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthenticated"];
            403: components["responses"]["Forbidden"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["ProblemDefault"];
        };
    };
}
