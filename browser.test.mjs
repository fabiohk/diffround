import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { browserCommand, openBrowser } from './browser.mjs';

test('start opens only the local dashboard address, with each system\'s own opener',async()=>{
  assert.deepEqual(browserCommand('http://127.0.0.1:4782/','darwin'),['open',['http://127.0.0.1:4782/']]);
  assert.deepEqual(browserCommand('http://127.0.0.1:4782','linux'),['xdg-open',['http://127.0.0.1:4782']]);
  assert.equal(browserCommand('http://localhost:4782/','win32')[0],'rundll32');
  for(const bad of ['https://example.org/','http://127.0.0.1:4782/?x=1','file:///etc/passwd','http://127.0.0.1:4782/ & calc'])
    assert.throws(()=>browserCommand(bad,'linux'),/endereço local/);
  const fake=(event)=>()=>{const child=new EventEmitter();child.unref=()=>{};setImmediate(()=>child.emit(event,new Error('x')));return child;};
  assert.equal(await openBrowser('http://127.0.0.1:4782/',{platform:'linux',run:fake('spawn')}),true);
  assert.equal(await openBrowser('http://127.0.0.1:4782/',{platform:'linux',run:fake('error')}),false);
});
