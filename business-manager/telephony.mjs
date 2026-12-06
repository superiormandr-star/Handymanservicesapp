const encoder = new TextEncoder();
const xmlEscape = (text) => String(text).replace(/[<>&"']/g,c=>(
  {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]
));
const response = (body) => new Response('<?xml version="1.0" encoding="UTF-8"?><Response>'+body+'</Response>',{
  headers:{'content-type':'text/xml; charset=UTF-8','cache-control':'no-store'}
});

async function verified(request, env, data) {
  const signature = request.headers.get('x-twilio-signature') ?? '';
  if (!env.TWILIO_AUTH_TOKEN || signature.length !== 28) return false;
  const key = await crypto.subtle.importKey('raw',encoder.encode(env.TWILIO_AUTH_TOKEN),
    {name:'HMAC',hash:'SHA-1'},false,['verify']);
  const payload = request.url + [...data.keys()].sort().map(key=>key+data.get(key)).join('');
  try {
    return await crypto.subtle.verify('HMAC',key,Uint8Array.from(atob(signature),c=>c.charCodeAt(0)),encoder.encode(payload));
  } catch { return false; }
}

export async function telephony(request, env, path) {
  if (request.method !== 'POST') return new Response('Method not allowed',{status:405});
  if (!env.TWILIO_AUTH_TOKEN || !env.TWILIO_ACCOUNT_SID || !env.DB) return new Response('Phone unavailable',{status:503});
  const limit = 12000;
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    return new Response('Unsupported media type',{status:415});
  }
  const reader = request.body?.getReader();
  if (!reader) return new Response('Body required',{status:400});
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return new Response('Payload too large',{status:413}); }
    text += decoder.decode(value,{stream:true});
  }
  const data = new URLSearchParams(text+decoder.decode());
  if (new Set(data.keys()).size !== data.size || data.get('AccountSid') !== env.TWILIO_ACCOUNT_SID ||
      !await verified(request,env,data)) return new Response('Forbidden',{status:403});
  const voice = env.TWILIO_VOICE ?? 'Polly.Joanna';
  const say = (text) => '<Say voice="'+xmlEscape(voice)+'">'+xmlEscape(text)+'</Say>';
  const intake = () => response('<Gather input="speech" language="en-US" speechTimeout="auto" timeout="8" action="/phone/message" method="POST">'+
    say('This is the automated assistant for Superior Maintenance and Remodeling. If you would like us to follow up, you may leave a transcribed message. After the prompt, please give your name, callback number, city, and what you need help with.')+
    '</Gather>'+say('We did not receive a message. Please call again. Goodbye.'));
  if (path === '/phone/answer') {
    const number = env.PHONE_FORWARD_TO ?? '';
    if (/^\+[1-9][0-9]{7,14}$/.test(number) && data.get('From') !== number && data.get('To') !== number) {
      return response(say('Thanks for calling Superior Maintenance and Remodeling. I will try to connect you.')+
        '<Dial timeout="18" action="/phone/forward-result" method="POST">'+xmlEscape(number)+'</Dial>');
    }
    return intake();
  }
  if (path === '/phone/forward-result') {
    return data.get('DialCallStatus') === 'completed' ? response('<Hangup/>') : intake();
  }
  const call = data.get('CallSid') ?? '';
  const message = data.get('SpeechResult')?.trim().slice(0,4000);
  if (!/^CA[a-f0-9]{32}$/i.test(call) || !message) return response(say('We did not receive a message. Please call again.'));
  await env.DB.prepare('INSERT OR IGNORE INTO business_manager_calls(call_sid,caller,message) VALUES(?,?,?)')
    .bind(call,(data.get('From') ?? '').slice(0,40),message).run();
  return response(say('Thank you. Your message was received. Goodbye.'));
}
