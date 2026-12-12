import { route, tutorApi } from '../../api';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

export const GET = route((request, ctx) => tutorApi().listConversations(request, ctx, undefined));
export const POST = route((request, ctx) => tutorApi().createConversation(request, ctx, undefined));
