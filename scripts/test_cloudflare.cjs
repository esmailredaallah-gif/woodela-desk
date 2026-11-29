const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

let fetchCalls = 0;
let properties = { TURNSTILE_SECRET: 'test-fixture', TURNSTILE_HOSTNAME: 'qa.example.test' };
let reply = { success: true, hostname: 'qa.example.test', action: 'checkout' };
let responseCode = 200;
let unreachable = false;
const scope = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({ getProperty: name => properties[name] }) },
  UrlFetchApp: {
    fetch: (url, params) => {
      fetchCalls++;
      assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
      assert.equal(params.method, 'post');
      assert.equal(new URLSearchParams(params.payload).get('secret'), 'test-fixture');
      if (unreachable) throw new Error('unreachable');
      return { getResponseCode: () => responseCode, getContentText: () => JSON.stringify(reply) };
    },
  },
});
vm.runInContext(fs.readFileSync('scripts/apps-script/turnstile.gs', 'utf8'), scope);
assert.throws(() => scope.requireWoodelaTurnstile_(''));
assert.throws(() => scope.requireWoodelaTurnstile_('a'.repeat(2049)));
assert.equal(fetchCalls, 0);
assert.doesNotThrow(() => scope.requireWoodelaTurnstile_('valid-fixture'));
for (const invalid of [
  { success: false, 'error-codes': ['timeout-or-duplicate'] },
  { ...reply, hostname: 'elsewhere.example.test' },
  { ...reply, action: 'other' },
]) {
  const validReply = reply;
  reply = invalid;
  assert.throws(() => scope.requireWoodelaTurnstile_('invalid-fixture'));
  reply = validReply;
}
responseCode = 503;
assert.throws(() => scope.requireWoodelaTurnstile_('unavailable'));
unreachable = true;
assert.throws(() => scope.requireWoodelaTurnstile_('network-error'));
delete properties.TURNSTILE_SECRET;
assert.throws(() => scope.requireWoodelaTurnstile_('not-configured'));
console.log('Turnstile candidate passed valid, missing, oversized, replay, hostname, action and outage checks.');
