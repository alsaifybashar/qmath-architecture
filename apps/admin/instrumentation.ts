import * as Sentry from '@sentry/nextjs';
import { createInstrumentation } from '@qmath/server/obs';

const instrumentation = createInstrumentation({ app: 'admin', sentry: Sentry });

export const register = instrumentation.register;
export const onRequestError = instrumentation.onRequestError;
