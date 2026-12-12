import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
// Relative path until @qmath/modules exports its content module (see the PR description).
import { createContentConsumer } from '../../../../../../../packages/modules/dist/content/events/index.js';

type Consume = ReturnType<typeof createContentConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createContentConsumer({
    db: createModuleDb('content'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
