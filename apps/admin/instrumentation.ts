import * as Sentry from '@sentry/nextjs';
// Relative path until @qmath/server exports `./obs` (see .factory/notes.md).
import { createInstrumentation } from '../../packages/server/dist/obs/index.js';

const instrumentation = createInstrumentation({ app: 'admin', sentry: Sentry });

export const register = instrumentation.register;
export const onRequestError = instrumentation.onRequestError;
