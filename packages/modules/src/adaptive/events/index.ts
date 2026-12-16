export { createAdaptiveConsumer } from './consumer.js';
export type { AdaptiveConsumerDeps } from './consumer.js';
export { adaptiveEventHandlers } from './handlers.js';
export type { AdaptiveHandlerDeps, Learner, WriteExportPart } from './handlers.js';
export { engineLearner } from './learner.js';
export { adaptivePrivacy } from './privacy.js';
export { emitErasureCompleted, emitExportPartReady, emitMasteryUpdated, emitRecommendationUpdated } from './producers.js';
