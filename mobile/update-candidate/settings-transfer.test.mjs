import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = readFileSync(new URL('../../account-preferences.js', import.meta.url), 'utf8');
const accountA = '00000000-0000-0000-0000-000000000001';
const accountB = '00000000-0000-0000-0000-000000000002';
const key = 'marmalade:window-theme';
const privateKey = 'marmalade:fixture-local-auth-token';

function fixtureAccountService() {
  const rows = new Map();
  return { rows, fail: false, async request(_table, query, method, items) {
    if (this.fail) throw Error('offline');
    if (method === 'POST') {
      for (const item of items) {
        const old = rows.get(item.user_id) ?? {};
        rows.set(item.user_id, { ...old, [item.preference_key]: item.preference_value });
      }
      return [];
    }
    const id = query.match(/user_id=eq\.([^&]+)/u)[1];
    return Object.entries(rows.get(id) ?? {}).map(([preference_key, preference_value]) => ({ preference_key, preference_value }));
  }};
}

function fixtureInstall(service) {
  const local = new Map(), session = new Map(), room = {};
  let publicStore, account, updateTimer, label = { textContent: '' }, reloadRequested = false;
  function boot() {
    class Storage {
      constructor(data) { this.data = data; }
      getItem(k) { return this.data.get(k) ?? null; }
      setItem(k, v) { this.data.set(k, String(v)); }
      removeItem(k) { this.data.delete(k); }
    }
    publicStore = new Storage(local);
    const window = {
      MarmaladePortablePreferences: {
        export: () => ({ [key]: publicStore.getItem(key), [privateKey]: publicStore.getItem(privateKey) }),
        valid: (_k, v) => v === null || ['light', 'dark'].includes(v),
      },
      MarmaladeAddonBridge: { state: room },
    };
    reloadRequested = false;
    vm.runInNewContext(source, {
      Storage, localStorage: publicStore, sessionStorage: new Storage(session), window,
      document: { getElementById: () => label, querySelector: () => null },
      location: { reload: () => { reloadRequested = true; } },
      setInterval: callback => { updateTimer = callback; }
    });
    account = window.MarmaladeAccountPreferences;
  }
  boot();
  const rest = service.request.bind(service);
  return {
    room, boot, tryIdleRefresh: () => updateTimer(),
    store: () => publicStore, label: () => label.textContent, reloadRequested: () => reloadRequested,
    connect: id => account.connect(id, rest), flush: id => account.flush(id, rest),
  };
}

test('only synced, allowlisted settings transfer to the same Somniel account and apply when idle', async () => {
  const service = fixtureAccountService(), legacy = fixtureInstall(service), fresh = fixtureInstall(service);
  legacy.store().setItem(key, 'dark');
  legacy.store().setItem(privateKey, 'dark');
  await legacy.connect(accountA); // App requests normal idle reload before activating the account scope.
  assert.equal(legacy.reloadRequested(), true);
  legacy.boot();
  await legacy.connect(accountA);
  await legacy.flush(accountA);
  assert.equal(legacy.label(), 'Saved to Somniel Account');
  assert.deepEqual(service.rows.get(accountA), { [key]: 'dark' });

  fresh.room.peer = {};
  await fresh.connect(accountA);
  assert.equal(fresh.reloadRequested(), false);
  assert.equal(fresh.store().getItem(key), null);
  delete fresh.room.peer;
  fresh.tryIdleRefresh();
  assert.equal(fresh.reloadRequested(), true);
  fresh.boot();
  await fresh.connect(accountA);
  assert.equal(fresh.store().getItem(key), 'dark');
  assert.equal(fresh.store().getItem(privateKey), null);

  const otherAccount = fixtureInstall(service);
  await otherAccount.connect(accountB);
  otherAccount.boot();
  await otherAccount.connect(accountB);
  assert.equal(otherAccount.store().getItem(key), null);
});

test('offline dirty settings remain local; fresh install gets only acknowledged state', async () => {
  const service = fixtureAccountService(), legacy = fixtureInstall(service);
  legacy.store().setItem(key, 'dark');
  await legacy.connect(accountA);
  legacy.boot();
  await legacy.connect(accountA);
  await legacy.flush(accountA);
  legacy.store().setItem(key, 'light');
  service.fail = true;
  await assert.rejects(legacy.flush(accountA), /offline/);
  assert.equal(legacy.label(), 'Saved locally · sync pending');
  assert.equal(legacy.store().getItem(key), 'light');

  service.fail = false;
  const fresh = fixtureInstall(service);
  await fresh.connect(accountA);
  fresh.boot();
  await fresh.connect(accountA);
  assert.equal(fresh.store().getItem(key), 'dark');
});
