export { createExamsConsumer, drainDatabase } from './consumer.js';
export type { ExamsConsumerDeps } from './consumer.js';
export { examsEventHandlers } from './handlers.js';
export type { ExamsHandlerDeps, WriteExportPart } from './handlers.js';
export { examsPrivacy } from './privacy.js';
export { emitErasureCompleted, emitExams, emitExportPartReady } from './producers.js';
