const test = require('node:test');
const assert = require('node:assert/strict');
const {passwordHash,passwordVerify}=require('../gen3-auth/core');
const {hashPassword,verifyPassword}=require('../lib/auth/password');
test('account password policy accepts four characters and preserves case',async()=>{
 for(const p of ['abcd','ABCD','1234','aB!2','a'.repeat(128)]){
  assert.ok(passwordVerify(p,passwordHash(p)));
  assert.ok(await verifyPassword(p,await hashPassword(p)));
 }
 assert.equal(passwordVerify('abcd',passwordHash('ABCD')),false);
 for(const p of ['abc','a'.repeat(129)]){assert.throws(()=>passwordHash(p));await assert.rejects(hashPassword(p));}
});
