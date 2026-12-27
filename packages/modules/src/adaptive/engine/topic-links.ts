/** For a topic, the earlier topics of its course that it builds on (content/course-plan). Bad data can hold a cycle. */
export type TopicLinks = ReadonlyMap<string, readonly string[]>;
export type ReadTopicLinks = () => Promise<TopicLinks>;

const LINKS_MS = 1_500;

/**
 * The links, or none when the read fails or is late: a learning event never fails for them. Call it outside a transaction, as
 * a wait for content would keep the student's rows locked.
 */
export async function linksOrNone(read: ReadTopicLinks, onError: (error: unknown) => void): Promise<TopicLinks> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the topic links took longer than ${LINKS_MS} ms`)), LINKS_MS);
  });
  try {
    return await Promise.race([read(), late]);
  } catch (error) {
    onError(error);
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}

/** Every topic that `topicId` builds on, directly or through others. */
function earlierThan(topicId: string, links: TopicLinks): Set<string> {
  const found = new Set<string>();
  const open = [topicId];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    for (const earlier of links.get(next) ?? []) {
      if (earlier === topicId || found.has(earlier)) continue;
      found.add(earlier);
      open.push(earlier);
    }
  }
  return found;
}

/**
 * The weak topics in the order to study them: as given, but each after those it builds on. `before` says that another weak
 * topic builds on it. The topics between two linked ones need not be weak.
 */
export function inStudyOrder(weak: readonly string[], links: TopicLinks): { topicId: string; before: boolean }[] {
  const earlier = new Map(
    weak.map((topicId) => {
      const all = earlierThan(topicId, links);
      return [topicId, weak.filter((t) => all.has(t))];
    }),
  );
  const before = new Set([...earlier.values()].flat());
  const ordered = new Set<string>();
  const seen = new Set<string>();
  const place = (topicId: string) => {
    if (seen.has(topicId)) return;
    seen.add(topicId);
    for (const t of earlier.get(topicId) ?? []) place(t);
    ordered.add(topicId);
  };
  for (const topicId of weak) place(topicId);
  return [...ordered].map((topicId) => ({ topicId, before: before.has(topicId) }));
}
