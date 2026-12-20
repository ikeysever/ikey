const test = require('node:test');
const assert = require('node:assert/strict');
const mount = require('../lib/device-heartbeat-router');

test('extended pulse is limited to the selected lock and 1500 ms', async () => {
  let save;
  const updates = [];
  const app = { get(){}, post(route, auth, handler){
    if(route.endsWith('/hardware-config')) save = handler;
  }};
  const store = {async dbCall(op, args){
    if(op==='db.select')return {rows:[{hardware_config:{version:1}}]};
    assert.equal(op,'db.update');
    updates.push(args.data.hardware_config.relay_pulse_ms);
    return {count:1};
  }};
  mount(app,{store});
  for (const [deviceId,ms,expected] of [
    ['Y8R69EXB',1500,200],['Y8R69EXB',1501,400],['Y8R69EXB',99,400],
    ['Y8R69EXB',300,200],['ABCD2345',501,400],['ABCD2345',500,200]
  ]) {
    const res={code:200,status(n){this.code=n;return this},json(){}};
    await save({params:{deviceId},projectUser:{global_role:'super_admin'},
      get:()=> 'https://ikey.onrender.com',body:{feedback_active_level:'HIGH',
      feedback_mode:'INPUT_PULLUP',relay_pulse_ms:ms,feedback_timeout_ms:3000,
      feedback_debounce_ms:100}},res);
    assert.equal(res.code,expected);
  }
  assert.deepEqual(updates,[1500,300,500]);
});
