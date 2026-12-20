import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digest } from './access.mjs';
import { saveVerifiedMember } from './passkeys.mjs';

const original = { actor: 'member', hash: 'old', credential: { id: 'credential', counter: 1 } };
const verified = { ...original.credential, counter: 2 };
const drive = { version: 1, stock: [], pickups: [], access: [original], ledgerFrom: 1 };
const signIn = (store) => saveVerifiedMember(store, 'drive', drive, original, verified, Date.now() + 10000);

test('passkey session retries the save after unrelated work and keeps the intervening version', async () => {
  const writes = [];
  const { key } = await signIn({
    get: async () => structuredClone({ ...drive, version: 2, name: 'New title' }),
    commit: async (...args) => { writes.push(args); return writes.length === 2; },
  });
  const [, saved, expected, line] = writes[1];
  assert.equal(expected, 2);
  assert.equal(saved.version, 3);
  assert.equal(saved.name, 'New title');
  assert.deepEqual(saved.access[0].credential, verified);
  assert.equal(saved.access[0].hash, digest(key));
  assert.equal(line.version, 3);
  assert.deepEqual(line.moves, []);
  assert.equal(original.credential.counter, 1);
});

test('passkey retries cannot undo a revocation, reissue or newer sign-in', async () => {
  for (const delta of [{disabled:true}, {hash:'new'}, {credential:verified}, {actor:'other'}]) {
    let attempts = 0;
    await assert.rejects(signIn({
      get: async () => ({ ...drive, version: 2, access: [{ ...original, ...delta }] }),
      commit: async () => { attempts++; return false; },
    }), /fresh passkey check/);
    assert.equal(attempts, 1);
  }
});
