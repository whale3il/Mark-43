import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerPath, buildPublicAuthPath, createCustomerRouter, makeRoute, parentRoute, parseCustomerLocation, parsePublicAuthPath, safeInternalPath, DASHBOARD_ROUTE, CREATE_ACCOUNT_PATH, SIGN_IN_PATH,
  type HistoryWindow,
} from '../utils/customerNavigation';

/** Faithful enough History API: an entry stack, pushState truncates forward entries, back/forward move the pointer. */
function fakeBrowser(startUrl = '/') {
  const entries: { url: string; state: any }[] = [{ url: startUrl, state: null }];
  let pos = 0;
  const win: HistoryWindow = {
    get location() { const [pathname, search = ''] = entries[pos].url.split('?'); return { pathname, search: search ? `?${search}` : '' }; },
    history: {
      get state() { return entries[pos].state; },
      pushState(state, _t, url) { entries.splice(pos + 1); entries.push({ url, state }); pos++; },
      replaceState(state, _t, url) { entries[pos] = { url, state }; },
      back() { if (pos > 0) pos--; },
    },
  } as HistoryWindow;
  return { win, urls: () => entries.map((e) => e.url), pos: () => pos, back: () => { if (pos > 0) pos--; }, forward: () => { if (pos < entries.length - 1) pos++; }, url: () => entries[pos].url };
}

test('URL scheme: parse/build round trip, nested pages, legacy links, rejects junk', () => {
  for (const path of ['/dashboard', '/accounts', '/accounts/savings', '/accounts/usd-wallet', '/messages', '/messages/abc-123', '/analytics?range=90d', '/transfers', '/cards', '/goals', '/bills', '/security', '/support']) {
    const [p, q] = path.split('?');
    assert.equal(buildCustomerPath(parseCustomerLocation(p, q ? `?${q}` : '')!), path);
  }
  assert.deepEqual(parseCustomerLocation('/', '?tab=messages&thread=t1'), makeRoute('messages', { threadId: 't1' }));   // legacy
  assert.equal(parseCustomerLocation('/', ''), null);
  for (const bad of ['/accounts/hax', '/statements', '/dashboard/x', '/messages/a/b', '/auth/callback', '/messages/../x']) assert.equal(parseCustomerLocation(bad, ''), null, bad);
  assert.equal(buildCustomerPath(parseCustomerLocation('/analytics', '?range=bogus')!), '/analytics');
});

test('Dashboard -> Accounts -> Savings: Back goes Accounts then Dashboard; Forward returns', () => {
  const b = fakeBrowser('/dashboard'); const r = createCustomerRouter(b.win);
  r.normalize();
  r.navigate(makeRoute('accounts')); r.navigate(makeRoute('accounts', { accountId: 'savings' }));
  assert.equal(b.url(), '/accounts/savings');
  b.back(); assert.equal(r.current()!.tab, 'accounts'); assert.equal(r.current()!.accountId, null);
  b.back(); assert.equal(b.url(), '/dashboard');
  b.forward(); assert.equal(b.url(), '/accounts');
  b.forward(); assert.equal(b.url(), '/accounts/savings');
});

test('same target never adds a duplicate entry; replace never adds one', () => {
  const b = fakeBrowser('/dashboard'); const r = createCustomerRouter(b.win); r.normalize();
  r.navigate(makeRoute('goals')); r.navigate(makeRoute('goals')); r.navigate(makeRoute('goals'), 'replace');
  assert.deepEqual(b.urls(), ['/dashboard', '/goals']);
});

test('in-app Back: uses history when there is an in-app entry, parent route when opened directly', () => {
  const b = fakeBrowser('/dashboard'); const r = createCustomerRouter(b.win); r.normalize();
  r.navigate(makeRoute('accounts')); r.navigate(makeRoute('accounts', { accountId: 'current' }));
  assert.equal(r.canGoBack(), true);
  assert.equal(r.back(), null); assert.equal(b.url(), '/accounts');   // history.back()

  const direct = fakeBrowser('/accounts/savings'); const d = createCustomerRouter(direct.win); d.normalize();
  assert.equal(d.canGoBack(), false);
  assert.equal(buildCustomerPath(d.back()!), '/accounts');           // parent, replacing (no new entry)
  assert.deepEqual(direct.urls(), ['/accounts']);
  assert.equal(buildCustomerPath(createCustomerRouter(direct.win).back()!), '/dashboard');
  assert.deepEqual(parentRoute(makeRoute('messages', { threadId: 'x' })), makeRoute('messages'));
});

test('sign-in cleanup replaces callback/legacy entries; Back never returns to them', () => {
  // Google redirect lands on /auth/callback, App replaces with the dashboard, then the customer navigates
  const b = fakeBrowser('/auth/callback'); const r = createCustomerRouter(b.win);
  const route = r.normalize(DASHBOARD_ROUTE);
  assert.equal(buildCustomerPath(route), '/dashboard'); assert.deepEqual(b.urls(), ['/dashboard']);
  r.navigate(makeRoute('accounts'));
  b.back(); assert.equal(b.url(), '/dashboard');
  assert.equal(r.canGoBack(), false);                                   // nothing earlier in-app, so Back cannot bounce to sign-in

  // legacy bookmark upgraded in place
  const old = fakeBrowser('/?tab=cards'); const o = createCustomerRouter(old.win); o.normalize();
  assert.deepEqual(old.urls(), ['/cards']);
});

test('protected link opened directly keeps its destination; only safe internal paths are accepted', () => {
  assert.equal(safeInternalPath('/accounts/savings'), '/accounts/savings');
  assert.equal(safeInternalPath('/messages/t1'), '/messages/t1');
  for (const bad of ['https://evil.test/', '//evil.test', '/\\evil', 'javascript:alert(1)', '/auth/callback', '/create-account', '/signup', '/login', '/signin', '/admin', '', null, 5]) assert.equal(safeInternalPath(bad as any), null, String(bad));
});

test('sign-out resets the URL so Back/Forward cannot show a protected page', () => {
  const b = fakeBrowser('/dashboard'); const r = createCustomerRouter(b.win); r.normalize();
  r.navigate(makeRoute('accounts', { accountId: 'savings' }));
  r.reset();
  assert.equal(b.url(), '/');
  assert.equal(r.current(), null);                       // '/' is not a page: the auth gate (signed out) decides what shows
});

test('public auth routes parse and build landing, create-account, and login cleanly', () => {
  assert.equal(parsePublicAuthPath('/'), 'landing');
  assert.equal(parsePublicAuthPath('/create-account'), 'signup');
  assert.equal(parsePublicAuthPath('/signup'), 'signup');
  assert.equal(parsePublicAuthPath('/login'), 'login');
  assert.equal(parsePublicAuthPath('/signin'), 'login');
  assert.equal(parsePublicAuthPath('/accounts/savings'), null);
  assert.equal(buildPublicAuthPath('landing'), '/');
  assert.equal(buildPublicAuthPath('signup'), CREATE_ACCOUNT_PATH);
  assert.equal(buildPublicAuthPath('login'), SIGN_IN_PATH);
});
