import { logJson } from '@qmath/server/next';
import { createModuleDb } from '@qmath/modules';
import { createProfileConsumer } from '@qmath/modules/profile/events';

type Consume = ReturnType<typeof createProfileConsumer>;

let consumer: Consume | undefined;

/** Built on first use so `next build` needs no database settings. */
export function consume(request: Request): ReturnType<Consume> {
  consumer ??= createProfileConsumer({
    db: createModuleDb('profile'),
    secrets: () => ({
      current: process.env['CONSUMER_SECRET'] ?? '',
      previous: process.env['CONSUMER_SECRET_PREVIOUS'],
    }),
    log: (entry) => logJson({ level: 'info', msg: 'consumer message', ...entry }),
  });
  return consumer(request);
}
