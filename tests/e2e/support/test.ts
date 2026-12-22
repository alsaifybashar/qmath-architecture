/// <reference lib="dom" />
import { expect, test as base, type BrowserContext } from '@playwright/test';
import { ADMIN_URL, WEB_URL } from './stack.js';

/**
 * `test` for every suite that opens a browser. A test fails when a page breaks the Content-Security-Policy, or when an
 * app page comes without the enforced production policy (report-only, or `next dev`, which allows `unsafe-eval`). It
 * watches every context of the worker, so pages opened in `beforeAll` count too.
 */
export const test = base.extend<{ cspClean: undefined }, { cspProblems: string[] }>({
  cspProblems: [
    async ({ browser }, use) => {
      const problems: string[] = [];
      const watch = (context: BrowserContext) => {
        // The event also reports what the browser does not log; the console also reports workers.
        void context.addInitScript(() => {
          document.addEventListener('securitypolicyviolation', (e) => {
            // eslint-disable-next-line no-console
            console.error(`securitypolicyviolation: ${e.effectiveDirective} blocked ${e.blockedURI} at ${e.sourceFile}:${e.lineNumber} ${e.sample}`);
          });
        });
        context.on('console', (message) => {
          if (/securitypolicyviolation|Content Security Policy/i.test(message.text())) problems.push(`${message.page()?.url()}: ${message.text()}`);
        });
        context.on('response', (response) => {
          const { origin } = new URL(response.url());
          const redirect = response.status() >= 300 && response.status() < 400;
          if (redirect || response.request().resourceType() !== 'document' || (origin !== WEB_URL && origin !== ADMIN_URL)) return;
          const policy = response.headers()['content-security-policy'];
          if (policy === undefined || policy.includes("'unsafe-eval'")) problems.push(`${response.url()}: no enforced production CSP, run pnpm dev start`);
        });
      };
      browser.on('context', watch);
      await use(problems);
      browser.off('context', watch);
      // What arrived after the last test.
      expect(problems).toEqual([]);
    },
    { scope: 'worker', auto: true },
  ],
  cspClean: [
    async ({ cspProblems }, use) => {
      await use(undefined);
      expect(cspProblems.splice(0)).toEqual([]);
    },
    { auto: true },
  ],
});
