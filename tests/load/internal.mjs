// `node internal.mjs <consumers|jobs> <name>`: one signed POST /api/internal/{kind}/{name}, as pg_net sends it. Local runs
// use it to publish the seeded content, because the shared `qmath` stack has no Vault URL pointing at this app.
import { signConsumerToken } from '../../packages/events/dist/token.js';

const [kind, name] = process.argv.slice(2);
const base = process.env.BASE_URL ?? '';
if (!['consumers', 'jobs'].includes(kind ?? '') || !name) throw new Error('usage: internal.mjs <consumers|jobs> <name>');
if (new URL(base).hostname !== '127.0.0.1') throw new Error('internal.mjs runs against a local app only');
const token = signConsumerToken(name, process.env.CONSUMER_SECRET ?? '', Date.now() / 1000);
const res = await fetch(`${base}/api/internal/${kind}/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
if (!res.ok) throw new Error(`${kind}/${name} answered ${res.status}: ${await res.text()}`);
