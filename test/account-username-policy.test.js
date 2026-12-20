const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('registration, login and GAS accept dotted usernames',()=>{
for(const file of ['public/app.js','gen3-auth/routes.js','gen3-auth/Code.gs']){
 const source=fs.readFileSync(path.join(__dirname,'..',file),'utf8');
 const matches=source.split('/^[a-z][a-z0-9_.]{3,23}$/').slice(1).map(()=>'/^[a-z][a-z0-9_.]{3,23}$/');
 assert.equal(matches.length,file==='gen3-auth/routes.js'?3:1,file);
 for(const match of matches){const re=new RegExp(match.slice(1,-1));for(const [value,expected] of [["ikeytest.1",true],["abc.",true],["abc",false],[".abc",false],["1abc",false],["Abcd",false],["abc-",false],["a.......................",true],["a........................",false]])assert.equal(re.test(value),expected,file+': '+value);}
}
});
