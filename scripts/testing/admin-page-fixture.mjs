// Shared synthetic backend for admin-page browser smokes. Every /api and /graphql request is
// answered here, so a smoke can never read or write a real shop.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { root } from './browser-smoke-catalog.mjs';

export const LANGUAGES = ['th', 'en'];
export const WIDTHS = [1280, 390];
/** Error text a driver could leak. No page may show it. */
export const INTERNAL_DETAIL = 'FAKE-INTERNAL-DETAIL relation "secret_table" does not exist';
export const graphqlFailure = (code = 'INTERNAL_SERVER_ERROR') =>
  ({ errors: [{ message: INTERNAL_DETAIL, extensions: { code } }], data: null });

export function smokeOrigin(fallback) {
  const base = process.env.BMS_SMOKE_URL || fallback;
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'Local fixture server only');
  return new URL(base).origin;
}

const shellData = (permissions, lang) => ({
  myBmsPermissions: permissions, bmsIsPlatformAdmin: false, bmsStoreProfile: { businessArchetype: 'restaurant' },
  bmsKitchenBoardEnabled: false, bmsWastageEnabled: false, bmsPackToolsConfigured: false, bmsActingTenant: null,
  bmsChannelHealthCount: 0, bmsInboxUnreadCount: 0, bmsMyMentionsUnreadCount: 0, bmsRestockReadyCount: 0,
  bmsMe: { id: '1', email: 'fake@example.test', language: lang, tenant: { id: 'FAKE', slug: 'fake' } },
});

/**
 * @param graphql (query, variables) => a full GraphQL body, or undefined for the shell default.
 * @param rest (pathname, request) => Playwright fulfil options, or undefined for `{}`.
 */
export async function openContext(browser, { base, lang, width, permissions = [], graphql = () => undefined, rest = () => undefined }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.addCookies([{ name: 'ADMIN_COOKIE', value: 'FAKE-browser-fixture', url: base }, { name: 'lang', value: lang, url: base }]);
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const isApi = /^\/(?:api\/|graphql$)/.test(url.pathname);
    if (!isApi) return url.origin === base ? route.continue() : route.abort();
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { isAuthenticated: true,
      admin: { id: '1', role: 'Manager', email: 'fake@example.test', name: 'FAKE manager', language: lang } } });
    if (/\/graphql$/.test(url.pathname)) {
      const { query = '', variables = {} } = request.postDataJSON() ?? {};
      const body = await graphql(query, variables);
      if (body === 'abort') return route.abort();
      return route.fulfill({ json: body ?? { data: shellData(permissions, lang) } });
    }
    return route.fulfill(await rest(url.pathname, request) ?? { json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, errors };
}

export async function assertClean({ page, errors }, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `${label}: page overflows horizontally by ${overflow}px`);
  const text = await page.locator('body').innerText();
  assert.ok(!text.includes('FAKE-INTERNAL-DETAIL'), `${label}: internal error text reached the operator`);
  assert.deepEqual(errors, [], `${label}: uncaught page errors`);
}

/** Toasts disappear by themselves, so wait for the text rather than sampling it. */
export const toast = (page, text) => page.locator('.ant-message-notice').getByText(text).first().waitFor();

/**
 * Bundles one real page component with the real Apollo client and translations. Used only for
 * pages behind a server-side identity gate, which cannot open without a database.
 */
export async function bundlePage(component, props = {}) {
  const web = path.join(root, 'apps/web');
  const esbuild = createRequire(path.join(web, 'package.json'))('esbuild');
  const link = `import { createElement } from 'react';
    export default function Link({ href, children, ...rest }) { return createElement('a', { href, ...rest }, children); }`;
  const result = await esbuild.build({
    stdin: { resolveDir: web, sourcefile: 'fixture-entry.tsx', loader: 'tsx', contents: `
      import 'antd/dist/reset.css'; // The same global CSS as app/layout.tsx.
      import '@/app/globals.css';
      import { createRoot } from 'react-dom/client';
      import { ApolloClient, ApolloProvider, HttpLink, InMemoryCache } from '@apollo/client';
      import { I18nProvider } from '@/lib/i18nContext';
      import Page from ${JSON.stringify(component)};
      const client = new ApolloClient({ cache: new InMemoryCache(), link: new HttpLink({ uri: '/graphql' }) });
      const lang = document.documentElement.lang === 'en' ? 'en' : 'th';
      createRoot(document.getElementById('root')!).render(<ApolloProvider client={client}>
        <I18nProvider lang={lang}><Page {...${JSON.stringify(props)}} /></I18nProvider></ApolloProvider>);` },
    bundle: true, write: false, outdir: 'fixture', format: 'iife', platform: 'browser', jsx: 'automatic',
    tsconfig: path.join(web, 'tsconfig.json'), logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{ name: 'next-link', setup(build) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'next-link', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: link, loader: 'js', resolveDir: web }));
    } }],
  });
  const text = suffix => result.outputFiles.find(file => file.path.endsWith(suffix))?.text ?? '';
  return { js: text('.js'), css: text('.css') };
}

export async function openBundledPage(browser, bundle, options) {
  const session = await openContext(browser, options);
  const url = `${options.base}/__fixture_page`;
  await session.context.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="${options.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/__fixture_page.css"></head><body style="margin:0"><div id="root"></div><script src="/__fixture_page.js"></script></body></html>` }));
  await session.context.route(`${options.base}/__fixture_page.js`, route => route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: bundle.js }));
  await session.context.route(`${options.base}/__fixture_page.css`, route => route.fulfill({ contentType: 'text/css; charset=utf-8', body: bundle.css }));
  await session.page.goto(url, { waitUntil: 'domcontentloaded' });
  return session;
}

/** The real Web server must refuse the gated page itself for an unverified session. */
export async function assertServerGate(browser, base, pathname, forbidden) {
  const { context, page } = await openContext(browser, { base, lang: 'th', width: 1280 });
  try {
    await page.goto(`${base}${pathname}`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(url => url.pathname !== pathname);
    assert.equal(await page.getByText(forbidden).count(), 0, `${pathname}: gated content rendered`);
  } finally { await context.close(); }
}

export async function run(name, scenario, { output, browser }) {
  try { await scenario(); console.log(`PASS ${name}`); }
  catch (error) {
    for (const context of browser.contexts()) for (const page of context.pages())
      await page.screenshot({ path: `${output}/${name.replace(/[^\w-]+/g, '-')}-failure.png`, fullPage: true }).catch(() => undefined);
    throw error;
  }
}
