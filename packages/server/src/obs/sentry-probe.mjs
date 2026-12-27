// Run by the test of each app, in the app's folder, so that a new @sentry/nextjs there runs it again:
//   node sentry-probe.mjs node|edge
// Prints everything the real SDK would send for one request with an error, a trace and an outgoing request. Sends nothing.
import { createServer, get } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const app = createRequire(resolve('package.json'));
const edge = process.argv[2] === 'edge';
const Sentry = edge ? app(join(dirname(app.resolve('@sentry/nextjs/package.json')), 'build/cjs/edge/index.js')) : app('@sentry/nextjs');
const { createInstrumentation } = await import(pathToFileURL(app.resolve('@qmath/server/obs')).href);

const envelopes = [];
const transport = () => ({ send: async (envelope) => (envelopes.push(JSON.parse(JSON.stringify(envelope))), { statusCode: 200 }), flush: async () => true });
const instrumentation = createInstrumentation({
  app: 'web',
  sentry: { ...Sentry, init: (options) => Sentry.init({ ...options, transport }) },
  env: { SENTRY_DSN: 'https://key@o1.ingest.de.sentry.io/1', SENTRY_TRACES_SAMPLE_RATE: '1' },
});
instrumentation.register();

const listen = (handler) => new Promise((done) => {
  const server = createServer(handler).listen(0, '127.0.0.1', () => done(server.address().port));
});
let outgoingHeaders;
const vendor = await listen((request, response) => {
  outgoingHeaders = request.headers;
  response.end('ok');
});

async function handle(request) {
  const route = '/api/planner/v1/ical/[file]';
  // As Next.js names its span before it knows the route.
  const attributes = { 'http.method': 'GET', 'http.target': request.url, 'http.route': route, 'next.span_type': 'BaseServer.handleRequest', 'client.address': '9.8.7.6' };
  await Sentry.startSpan({ name: `GET ${request.url}`, op: 'http.server', attributes }, async () => {
    Sentry.setUser({ id: '01JDEVSEED0VSERSECRET00000', email: 'eva@example.se' });
    await fetch(`http://127.0.0.1:${vendor}/v1/customers/cus_OUTSECRET?email=OUTQUERY`, { headers: { 'x-out': 'OUTHEADER' } });
    Sentry.startSpan({ name: "select 'DBSECRET'", op: 'db', attributes: { 'db.query.text': "select 'DBSECRET'" } }, (span) => span.setStatus({ code: 2, message: 'no STATUSSECRET' }));
    console.error('CONSOLESECRET'); // eslint-disable-line no-console -- the SDK records console lines
    const error = new Error(`no user 01JDEVSEED0VSERSECRET00000 (eva@example.se, 9.8.7.6) at https://qmath.example${request.url}`);
    instrumentation.onRequestError(error, { path: request.url, method: 'GET', headers: request.headers }, { routerKind: 'App Router', routePath: route, routeType: 'route' });
  });
}
const port = await listen((request, response) => handle(request).then(() => response.end('ok')));
const headers = {
  'x-correlation-id': 'corr-12345678', 'x-forwarded-for': '9.8.7.6', 'x-qmath-page-owner': 'OWNERSECRET', 'user-agent': 'AGENTSECRET',
  cookie: 'sb-x-auth-token=SESSIONSECRET; other=COOKIESECRET', authorization: 'Bearer BEARERSECRET',
};
await new Promise((done) => get({ port, host: '127.0.0.1', path: '/api/planner/v1/ical/TOKENSECRET1.ics?x=QUERYSECRET', headers }, (response) => response.resume().on('end', done)));
await new Promise((done) => setTimeout(done, 200));
await Sentry.flush(3000);
process.stdout.write(JSON.stringify({ envelopes, outgoingHeaders }), () => process.exit(0));
