// Coordinator-only signing. Key path from env, passphrase from env or stdin prompt
// supplied by the coordinator/CI secret — never hardcoded, echoed, or logged.
// SUR_PRIVATE_KEY_PATH=/path/key.pem  SUR_KEY_PASSPHRASE=... (CI secret) 
// This worker did NOT sign with the real key.
import fs from 'node:fs';import crypto from 'node:crypto';
import {signOrReuse,KEY_ID,PINNED_B64} from '../shared/sur.mjs';
export function signFromEnv(manifest,previous=null){
 const p=process.env.SUR_PRIVATE_KEY_PATH; if(!p)return null;
 const pem=fs.readFileSync(p,'utf8');
 const key=crypto.createPrivateKey({key:pem,passphrase:process.env.SUR_KEY_PASSPHRASE||undefined});
 const pub=crypto.createPublicKey({key:Buffer.from(PINNED_B64,'base64'),format:'der',type:'spki'});
 // Fail closed if private key does not match pinned public key
 const derived=crypto.createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
 if(derived!==PINNED_B64)throw Error('private key does not match pinned somniel-sur-2026-1 — refusing');
 return signOrReuse(manifest,previous,key,pub,KEY_ID).manifest}
