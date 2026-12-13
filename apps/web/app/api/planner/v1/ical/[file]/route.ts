import { plannerApi, route } from '../../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

// `/v1/ical/{token}.ics`: a segment cannot carry a suffix in Next.js, so the handler strips `.ics` itself.
export const GET = route(async (request, ctx, { params }: { params: Promise<{ file: string }> }) =>
  plannerApi().getIcalCalendar(request, ctx, await params),
);
