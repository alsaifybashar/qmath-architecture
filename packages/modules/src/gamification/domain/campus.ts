import { BlockList, isIP } from 'node:net';

/** Universities by their own network. Each range is checked in RIPE before it is added (ADR-0070). */
const NETWORKS = {
  // LIUNET
  liu: [['130.236.0.0', 16]],
  // KTHLAN-0-63
  kth: [['130.237.0.0', 18]],
} as const satisfies Record<string, readonly (readonly [string, number])[]>;

export type Campus = keyof typeof NETWORKS;

const lists = Object.entries(NETWORKS).map(([campus, ranges]) => {
  const list = new BlockList();
  for (const [net, prefix] of ranges) list.addSubnet(net, prefix, 'ipv4');
  return [campus as Campus, list] as const;
});

/** The university whose network the address belongs to. The address itself is not kept. */
export function campusOf(ip: string | undefined): Campus | undefined {
  const address = ip?.trim() ?? '';
  const version = isIP(address);
  if (version === 0) return undefined;
  return lists.find(([, list]) => list.check(address, version === 6 ? 'ipv6' : 'ipv4'))?.[0];
}
