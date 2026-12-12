import test from 'node:test';
import assert from 'node:assert/strict';
import { githubClientId, pollDeviceFlow, startDeviceFlow } from './connectors/github-device.mjs';

const respond=(data,check)=>async(url,options)=>{check?.(url,options);return new Response(JSON.stringify(data),{status:200});};

test('the client ID comes from DIFFROUND_GITHUB_CLIENT_ID and must look like one',()=>{
  assert.equal(githubClientId({DIFFROUND_GITHUB_CLIENT_ID:'Ov23liFICTIONAL01'}),'Ov23liFICTIONAL01');
  assert.equal(githubClientId({DIFFROUND_GITHUB_CLIENT_ID:'not valid!'}),'');
  assert.equal(githubClientId({}),'');
});

test('startDeviceFlow asks GitHub for a code with only the client ID and checks the answer',async()=>{
  const flow=await startDeviceFlow({clientId:'Ov23liFICTIONAL01',fetchImpl:respond(
    {device_code:'a'.repeat(40),user_code:'WDJB-MJHT',verification_uri:'https://github.com/login/device',expires_in:900,interval:5},
    (url,options)=>{
      assert.equal(url,'https://github.com/login/device/code');
      assert.equal(options.headers.Accept,'application/json');
      assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)),{client_id:'Ov23liFICTIONAL01',scope:'repo'});
    })});
  assert.deepEqual(flow,{deviceCode:'a'.repeat(40),userCode:'WDJB-MJHT',verificationUri:'https://github.com/login/device',interval:5,expiresIn:900});
  await assert.rejects(startDeviceFlow({clientId:'Ov23liFICTIONAL01',fetchImpl:respond(
    {device_code:'a'.repeat(40),user_code:'WDJB-MJHT',verification_uri:'https://evil.example/login',expires_in:900,interval:5})}),/inesperado/);
  await assert.rejects(startDeviceFlow({clientId:'Ov23liFICTIONAL01',fetchImpl:respond({error:'device_flow_disabled'})}),/Device Flow/);
  await assert.rejects(startDeviceFlow({clientId:''}),/client ID/);
});

test('pollDeviceFlow waits on pending, slows down when asked and stops on every other error',async()=>{
  const args={clientId:'Ov23liFICTIONAL01',deviceCode:'a'.repeat(40)};
  assert.deepEqual(await pollDeviceFlow({...args,fetchImpl:respond({error:'authorization_pending'},(url,options)=>{
    assert.equal(url,'https://github.com/login/oauth/access_token');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)),
      {client_id:'Ov23liFICTIONAL01',device_code:'a'.repeat(40),grant_type:'urn:ietf:params:oauth:grant-type:device_code'});
    assert.equal(new URLSearchParams(options.body).has('client_secret'),false);
  })}),{pending:true});
  assert.deepEqual(await pollDeviceFlow({...args,fetchImpl:respond({error:'slow_down',interval:10})}),{slowDown:true,interval:10});
  assert.deepEqual(await pollDeviceFlow({...args,fetchImpl:respond({access_token:'gho_fictional_123456',token_type:'bearer',scope:'repo'})}),{token:'gho_fictional_123456'});
  for(const [error,text] of [['expired_token',/expirou/],['access_denied',/cancelado/]]){
    await assert.rejects(pollDeviceFlow({...args,fetchImpl:respond({error})}),e=>e.name==='DeviceFlowError'&&e.code===error&&text.test(e.message));
  }
  await assert.rejects(pollDeviceFlow({...args,fetchImpl:async()=>{throw new Error('offline');}}),/internet/);
});
