// Run by the test of each app, in the app's folder, so that a new @sentry/nextjs there runs it again:
//   node sentry-probe.mjs node|edge
// Prints everything the real SDK would send for two alerts, and for two requests that each have an error, a trace and an
// outgoing request. Sends nothing.
import { createServer, get } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const app = createRequire(resolve('package.json'));
const edge = process.argv[2] === 'edge';
const Sentry = edge ? app(join(dirname(app.resolve('@sentry/nextjs/package.json')), 'build/cjs/edge/index.js')) : app('@sentry/nextjs');
const { createInstrumentation, reportAlert } = await import(pathToFileURL(app.resolve('@qmath/server/obs')).href);

const envelopes = [];
const transport = () => ({ send: async (envelope) => (envelopes.push(JSON.parse(JSON.stringify(envelope))), { statusCode: 200 }), flush: async () => true });
const instrumentation = createInstrumentation({
  app: 'web',
  sentry: { ...Sentry, init: (options) => Sentry.init({ ...options, transport }) },
  env: {
    SENTRY_DSN: 'https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1',
    SENTRY_TRACES_SAMPLE_RATE: '1',
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_SHA: 'deadbeef', // With a release, the SDK also counts requests.
  },
});
instrumentation.register();
for (const module of ['exams', 'billing']) reportAlert('dead-letter-depth', `RB-07: dead-letter queue not empty (dead-letter-depth, ${module})`, { module });

const listen = (handler) => new Promise((done) => {
  const server = createServer(handler).listen(0, '127.0.0.1', () => done(server.address().port));
});
let outgoingHeaders;
const vendor = await listen((request, response) => {
  outgoingHeaders = request.headers;
  response.end('ok');
});

async function handle(request) {
  // Next.js knows the route of the first request; the second one fails in the middleware, before there is a route.
  const route = request.url.startsWith('/api/') ? '/api/planner/v1/ical/[file]' : undefined;
  // As Next.js names its span before it knows the route.
  const attributes = { 'http.method': 'GET', 'http.target': request.url, ...(route && { 'http.route': route }), 'next.span_type': 'BaseServer.handleRequest', 'client.address': '9.8.7.6' };
  const { 'sentry-trace': sentryTrace, baggage } = request.headers;
  await Sentry.continueTrace({ sentryTrace, baggage }, () => Sentry.startSpan({ name: `GET ${request.url}`, op: 'http.server', attributes }, async () => {
    Sentry.setUser({ id: '01JDEVSEED0VSERSECRET00000', email: 'eva@example.se' });
    await fetch(`http://127.0.0.1:${vendor}/v1/customers/cus_OUTSECRET/O'OUTSECRET?email=OUTQUERY`, { headers: { 'x-out': 'OUTHEADER' } });
    Sentry.startSpan({ name: "select 'DBSECRET'", op: 'db', attributes: { 'db.query.text': "select 'DBSECRET'" } }, (span) => span.setStatus({ code: 2, message: 'no STATUSSECRET' }));
    console.error('CONSOLESECRET'); // eslint-disable-line no-console -- the SDK records console lines
    const error = new Error(`no user_01JDEVSEED0VSERSECRET00000 (eva@example.se, ::ffff:9.8.7.6, 2a02::5ec, cus_NffrFeSECRET00) at https://qmath.example${request.url}`);
    // The middleware adds the correlation ID after the SDK has read the request.
    const headers = route ? { ...request.headers, 'x-correlation-id': 'corr-12345678' } : request.headers;
    instrumentation.onRequestError(error, { path: request.url, method: 'GET', headers }, { routerKind: 'App Router', routePath: route ?? request.url, routeType: route ? 'route' : 'middleware' });
  }));
}
const port = await listen((request, response) => handle(request).then(() => response.end('ok')));
const request = (path, headers) => new Promise((done) => get({ port, host: '127.0.0.1', path, headers }, (response) => response.resume().on('end', done)));
const headers = {
  'x-forwarded-for': '9.8.7.6', 'x-qmath-page-owner': 'OWNERSECRET', 'user-agent': 'AGENTSECRET',
  cookie: 'sb-x-auth-token=SESSIONSECRET; other=COOKIESECRET', authorization: 'Bearer BEARERSECRET',
};
await request('/api/planner/v1/ical/TOKENSECRET1.ics?x=QUERYSECRET', headers);
await request('/en/people/O\'PATHSECRET/"QUOTESECRET/[BRACKETSECRET/<ANGLESECRET/%20ESCSECRET/\\BACKSECRET/act?s=\'MWSECRET?t="TWOSECRET', {
  ...headers,
  'x-correlation-id': 'CORRSECRET of eva@example.se',
  'sentry-trace': '0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1',
  baggage: ['trace_id=0af7651916cd43dd8448eb211c80319c', 'sampled=true', ...['release', 'environment', 'public_key', 'transaction'].map((key) => `${key}=BAGSECRET`)].map((pair) => `sentry-${pair}`).join(','),
});
await new Promise((done) => setTimeout(done, 200));
await Sentry.close(3000);
process.stdout.write(JSON.stringify({ envelopes, outgoingHeaders }), () => process.exit(0));
