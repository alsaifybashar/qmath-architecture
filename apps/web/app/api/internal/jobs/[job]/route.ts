import { route } from '@qmath/server/next';
import { createJobRunner } from '../internal';
import { jobs } from '../jobs';

export const dynamic = 'force-dynamic';
// billing-stripe needs the most: 4 x 12 s + 1 s (ADR-0032). The others stop starting work after 15 s or batch-limit.
export const maxDuration = 60;

const run = createJobRunner(jobs);

export const POST = route((request, _ctx, { params }: { params: Promise<{ job: string }> }) =>
  params.then(({ job }) => run(request, job)),
);
