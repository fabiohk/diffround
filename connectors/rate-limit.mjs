// Turns a provider's rate-limit headers into a short wait hint, in minutes,
// so the message says when a refresh can work again. Unknown or absurd values
// give no hint rather than a wrong one.
const MAX_WAIT_SECONDS=6*60*60;

export function retryHint(headers,now=Date.now()){
  const header=name=>headers?.get?.(name)?.trim()??'';
  let seconds=null;
  const after=header('retry-after');
  if(/^\d{1,6}$/.test(after))seconds=Number(after);
  else {
    const reset=header('x-ratelimit-reset')||header('ratelimit-reset');
    if(/^\d{9,11}$/.test(reset))seconds=Number(reset)-Math.floor(now/1000);
  }
  if(seconds===null||seconds<0||seconds>MAX_WAIT_SECONDS)return '';
  const minutes=Math.max(1,Math.ceil(seconds/60));
  return minutes===1?' Tente de novo em cerca de 1 minuto.':' Tente de novo em cerca de '+minutes+' minutos.';
}
