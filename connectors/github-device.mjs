// "Entrar com GitHub" through GitHub's OAuth device flow. It needs only the public client ID of an OAuth App with
// Device Flow turned on, never a client secret, so it works on a computer with no server of its own.
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow
import { setting } from '../settings.mjs';

// The client ID of DiffRound's own OAuth App goes here once it exists. DIFFROUND_GITHUB_CLIENT_ID wins over it.
export const DEFAULT_GITHUB_CLIENT_ID='';
export const GITHUB_DEVICE_SCOPE='repo';
export const GITHUB_DEVICE_PAGE='https://github.com/login/device';
const CODE_URL='https://github.com/login/device/code';
const TOKEN_URL='https://github.com/login/oauth/access_token';
const GRANT='urn:ietf:params:oauth:grant-type:device_code';

export class DeviceFlowError extends Error {
  constructor(message,code=''){super(message);this.name='DeviceFlowError';this.code=code;}
}

const validClientId=id=>typeof id==='string'&&/^[A-Za-z0-9._-]{8,64}$/.test(id);

// The client ID to use, or '' when none is set: the dashboard hides the button then.
export function githubClientId(env=process.env){
  const value=(setting('GITHUB_CLIENT_ID',env)??DEFAULT_GITHUB_CLIENT_ID).trim();
  return validClientId(value)?value:'';
}

async function post(fetchImpl,url,body){
  let res;
  try{
    res=await fetchImpl(url,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams(body).toString(),redirect:'error',signal:AbortSignal.timeout(15000)});
  }catch{throw new DeviceFlowError('Não consegui falar com o GitHub agora. Confira a internet e tente de novo.');}
  const text=await res.text();
  if(text.length>8192)throw new DeviceFlowError('O GitHub respondeu de um jeito inesperado.');
  let data;
  try{data=JSON.parse(text);}catch{data=null;}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new DeviceFlowError('O GitHub respondeu de um jeito inesperado.');
  return {status:res.status,data};
}

const stops={
  expired_token:'O código expirou. Clique em Entrar com GitHub de novo.',
  access_denied:'O login foi cancelado no GitHub.',
  device_flow_disabled:'O app OAuth do DiffRound está sem o Device Flow ligado nas configurações do GitHub.',
  incorrect_client_credentials:'O client ID do app OAuth não foi aceito pelo GitHub. Confira DIFFROUND_GITHUB_CLIENT_ID.',
  incorrect_device_code:'O GitHub não reconheceu este login. Comece de novo.',
  unsupported_grant_type:'O GitHub não aceitou o pedido de login. Comece de novo.'
};
const stopped=code=>new DeviceFlowError(stops[code]||'O GitHub não concluiu o login. Comece de novo.',code);

// Step 1: asks GitHub for a code the person types on github.com/login/device.
export async function startDeviceFlow({clientId,scope=GITHUB_DEVICE_SCOPE,fetchImpl=globalThis.fetch}={}){
  if(!validClientId(clientId))throw new DeviceFlowError('Entrar com GitHub precisa de um client ID de app OAuth.');
  const {data}=await post(fetchImpl,CODE_URL,{client_id:clientId,scope});
  if(typeof data.error==='string')throw stopped(data.error);
  const {device_code:deviceCode,user_code:userCode,verification_uri:uri}=data;
  const interval=Number.isInteger(data.interval)&&data.interval>0&&data.interval<=60?data.interval:5;
  const expiresIn=Number.isInteger(data.expires_in)&&data.expires_in>0&&data.expires_in<=3600?data.expires_in:900;
  if(typeof deviceCode!=='string'||!/^[A-Za-z0-9]{20,100}$/.test(deviceCode)||
     typeof userCode!=='string'||!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(userCode)||uri!==GITHUB_DEVICE_PAGE)
    throw new DeviceFlowError('O GitHub respondeu de um jeito inesperado.');
  return {deviceCode,userCode,verificationUri:uri,interval,expiresIn};
}

// Step 3: asks once whether the person has entered the code. Returns {pending}, {slowDown, interval} or {token}.
export async function pollDeviceFlow({clientId,deviceCode,fetchImpl=globalThis.fetch}={}){
  const {data}=await post(fetchImpl,TOKEN_URL,{client_id:clientId,device_code:deviceCode,grant_type:GRANT});
  if(data.error==='authorization_pending')return {pending:true};
  if(data.error==='slow_down')return {slowDown:true,interval:Number.isInteger(data.interval)&&data.interval>0&&data.interval<=120?data.interval:null};
  if(typeof data.error==='string')throw stopped(data.error);
  const token=data.access_token;
  if(typeof token!=='string'||token.length<8||token.length>4096||/[\s\x00-\x1f\x7f-\x9f]/.test(token))
    throw new DeviceFlowError('O GitHub respondeu de um jeito inesperado.');
  return {token};
}
