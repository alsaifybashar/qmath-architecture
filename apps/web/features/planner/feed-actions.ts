import type { IcalFeedState, plannerApi } from './api';
import type { PlannerMessages } from './messages';

export interface FeedPanel {
  /** Undefined until the first answer. */
  feed: IcalFeedState | 'failed' | undefined;
  /** The secret URL: only in memory, from its creation until the student hides it, removes it or leaves. */
  url: string | undefined;
  notice: Extract<keyof PlannerMessages, 'feedCreateFailed' | 'feedRemoved' | 'feedUnavailable' | 'failed' | 'feedCopied' | 'feedCopyByHand'> | undefined;
  busy: boolean;
}

export const NO_FEED: FeedPanel = { feed: undefined, url: undefined, notice: undefined, busy: false };

type Api = Pick<typeof plannerApi, 'feed' | 'createFeed' | 'removeFeed'>;
type SetPanel = (panel: FeedPanel) => void;

async function readFeed(api: Api): Promise<IcalFeedState | 'failed'> {
  const r = await api.feed();
  return r.ok && typeof r.body?.exists === 'boolean' ? r.body : 'failed';
}

export async function loadFeed(panel: FeedPanel, set: SetPanel, api: Api): Promise<void> {
  if (panel.busy) return;
  set({ ...panel, notice: undefined, busy: true });
  const feed = await readFeed(api);
  set({ feed, url: undefined, notice: feed === 'failed' ? 'feedUnavailable' : undefined, busy: false });
}

/** Creates or replaces the link. Stays busy while it reloads, so an old answer never hides a newer link. */
export async function createLink(panel: FeedPanel, set: SetPanel, api: Api): Promise<void> {
  if (panel.busy) return;
  set({ ...panel, notice: undefined, busy: true });
  const r = await api.createFeed();
  if (r.ok && r.body?.url) return set({ feed: { exists: true }, url: r.body.url, notice: undefined, busy: false });
  // A lost response may still have replaced the link.
  set({ feed: await readFeed(api), url: undefined, notice: 'feedCreateFailed', busy: false });
}

export async function removeLink(panel: FeedPanel, set: SetPanel, api: Api): Promise<void> {
  if (panel.busy) return;
  set({ ...panel, notice: undefined, busy: true });
  const r = await api.removeFeed();
  // A lost response may still have removed the link.
  const feed = r.ok ? { exists: false } : await readFeed(api);
  const removed = feed !== 'failed' && !feed.exists;
  set({ feed, url: removed ? undefined : panel.url, notice: removed ? 'feedRemoved' : 'failed', busy: false });
}
