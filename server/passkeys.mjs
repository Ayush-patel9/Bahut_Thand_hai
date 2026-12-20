import {generateRegistrationOptions, generateAuthenticationOptions,
  verifyRegistrationResponse, verifyAuthenticationResponse} from '@simplewebauthn/server';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {identify, digest} from './access.mjs';
import {DomainError} from './domain.mjs';
import {commitWorkspace} from './commit.mjs';

const NONCE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function passkey(store,id,authorization,origin,expected,body) {
  if (!expected || origin !== expected) throw new DomainError('Open the drive on its original secure site.',403);
  if (!['register','login'].includes(body.mode)) throw new DomainError('Choose a passkey action.');
  const rpID=new URL(expected).hostname;
  const state=await store.get(id);
  if(!state?.access) throw new DomainError('Passkeys require a private drive.',400);
  const register=body.mode==='register';
  const member=register ? identify(state,authorization) : null;
  if(!body.response) {
    const options=register ? await generateRegistrationOptions({
      rpID,rpName:'WarmRoute',userName:member.role+'-'+member.actor.slice(0,8),
      authenticatorSelection:{residentKey:'required',userVerification:'required'}
    }) : await generateAuthenticationOptions({rpID,userVerification:'required'});
    const nonce=randomUUID();
    const challenge={version:1,challenge:options.challenge,actor:member?.actor??null,until:Date.now()+120000};
    if(!await store.put('auth:'+id+':'+nonce,challenge)) throw new DomainError('Retry sign-in.',409);
    return {options,nonce};
  }
  if (typeof body.nonce !== 'string' || !NONCE.test(body.nonce)) throw new DomainError('Start a fresh passkey check.',409);
  const keyId='auth:'+id+':'+body.nonce;
  const row=await store.get(keyId);
  if(!row || row.until<=Date.now() || row.actor!==(member?.actor??null) ||
    !await store.put(keyId,{version:2,until:0},1)) throw new DomainError('Start a fresh passkey check.',409);
  const account=state.access.find(a=>register ? a.actor===member.actor :
    a.credential && a.credential.id===body.response.id);
  if(!account || account.disabled) throw new DomainError('Passkey is not available for this drive member.',403);
  let verifiedCredential;
  const checks={response:body.response,expectedChallenge:row.challenge,expectedOrigin:expected,
    expectedRPID:rpID,requireUserVerification:true};
  try {
    if(register) {
      const {verified,registrationInfo}=await verifyRegistrationResponse(checks);
      if(!verified) throw Error();
      const {id,publicKey,counter}=registrationInfo.credential;
      verifiedCredential={id,publicKey:Buffer.from(publicKey).toString('base64url'),counter};
    } else {
      const credential={...account.credential,publicKey:Buffer.from(account.credential.publicKey,'base64url')};
      const result=await verifyAuthenticationResponse({...checks,credential});
      if(!result.verified) throw Error();
      verifiedCredential = { ...account.credential, counter: result.authenticationInfo.newCounter };
    }
  } catch {throw new DomainError('Passkey verification failed.',403);}
  return saveVerifiedMember(store, id, state, account, verifiedCredential, row.until, register ? authorization : null);
}

// The challenge has already been consumed exactly once. Only replay the conditional
// save, and only across changes that left this membership and credential untouched.
export async function saveVerifiedMember(store, id, state, original, credential, until, authorization) {
  const key = randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const account = state?.access?.find(a => a.actor === original.actor);
    if (!account || account.disabled || !isDeepStrictEqual(account, original) || until <= Date.now()) {
      throw new DomainError('Start a fresh passkey check.', 409);
    }
    if (authorization) identify(state, authorization);
    const after = structuredClone(state);
    Object.assign(after.access.find(a => a.actor === original.actor), {
      credential, hash: digest(key), until: Date.now() + 12 * 3600000,
    });
    after.version++;
    if (await commitWorkspace(store, { id, before: state, after, action: { type: 'passkey-sign-in' }, actor: { role: 'system' } })) {
      return { key };
    }
    if (attempt < 4) state = await store.get(id);
  }
  throw new DomainError('Drive updated. Retry sign-in.', 409);
}
