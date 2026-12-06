const json = async (url, options) => {
  const response = await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error('Provider HTTP '+response.status);
  return response.json();
};

export async function contractNotices(key, query, now = new Date()) {
  const url = new URL('https://api.sam.gov/opportunities/v2/search');
  const format = (date) => date.toISOString().slice(0,10).split('-').slice(1).concat(date.getUTCFullYear()).join('/');
  const from = new Date(+now - 90 * 86400000);
  url.search = new URLSearchParams({
    api_key:key,title:query,postedFrom:format(from),postedTo:format(now),limit:'30',ptype:'o'
  });
  const result = await json(url);
  if (!Array.isArray(result.opportunitiesData) && result.totalRecords !== 0) throw new Error('Unexpected SAM.gov response');
  return (result.opportunitiesData ?? []).filter(row => row.active === 'Yes' &&
    /^[a-f0-9]{32}$/i.test(row.noticeId) && Number.isFinite(Date.parse(row.responseDeadLine)) &&
    Date.parse(row.responseDeadLine) > +now).slice(0,10).map(row => ({
      title:row.title, deadline:row.responseDeadLine, agency:row.fullParentPathName,
      url:'https://sam.gov/workspace/contract/opp/'+row.noticeId+'/view'
    }));
}

export async function gmail(env, data) {
  const access = await json('https://oauth2.googleapis.com/token',{
    method:'POST',body:new URLSearchParams({
      client_id:env.MANAGER_GMAIL_CLIENT_ID,client_secret:env.MANAGER_GMAIL_CLIENT_SECRET,
      refresh_token:env.MANAGER_GMAIL_REFRESH_TOKEN,grant_type:'refresh_token'
    })
  });
  if (!access.access_token) throw new Error('Missing Google access token');
  const call = (path, options = {}) => json('https://gmail.googleapis.com/gmail/v1/users/me/'+path,{
    ...options,headers:{authorization:'Bearer '+access.access_token,'content-type':'application/json'}
  });
  if (data.action === 'email-list') {
    const result = await call('messages?'+new URLSearchParams({q:data.query,maxResults:'8'}));
    return Promise.all((result.messages ?? []).map(async ({id}) => {
      const message = await call('messages/'+encodeURIComponent(id)+'?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date');
      return {id, snippet:message.snippet, headers:message.payload?.headers ?? []};
    }));
  }
  if (data.action === 'email-read') {
    const message = await call('messages/'+encodeURIComponent(data.id)+'?format=full');
    const plain = (part) => {
      if (part?.mimeType === 'text/plain' && part.body?.data) {
        const decoded = atob(part.body.data.replace(/-/g,'+').replace(/_/g,'/'));
        return new TextDecoder().decode(Uint8Array.from(decoded,c=>c.charCodeAt(0)));
      }
      for (const child of part?.parts ?? []) {
        const text = plain(child);
        if (text) return text;
      }
      return '';
    };
    return {id:message.id, snippet:message.snippet, text:plain(message.payload).slice(0,12000),
      headers:(message.payload?.headers ?? []).filter(h => ['from','to','subject','date'].includes(h.name.toLowerCase()))};
  }
  if (data.action === 'email-label') {
    return call('messages/'+encodeURIComponent(data.id)+'/modify',{
      method:'POST',body:JSON.stringify({addLabelIds:[data.label]})
    }).then(result=>({id:result.id,labels:result.labelIds}));
  }
  const b64 = (value) => btoa(Array.from(new TextEncoder().encode(value),byte=>String.fromCharCode(byte)).join(''));
  const raw = [
    'To: '+data.to, 'Subject: =?UTF-8?B?'+b64(data.subject)+'?=', 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    b64(data.note).match(/.{1,76}/g).join('\r\n')
  ].join('\r\n');
  return call('drafts',{method:'POST',body:JSON.stringify({message:{
    raw:b64(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
  }})}).then(result=>({id:result.id}));
}

export async function outlook(env,data) {
  const tenant = env.MANAGER_OUTLOOK_TENANT || 'common';
  if (!/^[a-zA-Z0-9.-]{1,120}$/.test(tenant)) throw new Error('Invalid Microsoft tenant');
  const access = await json('https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/token',{
    method:'POST',body:new URLSearchParams({
      client_id:env.MANAGER_OUTLOOK_CLIENT_ID,client_secret:env.MANAGER_OUTLOOK_CLIENT_SECRET,
      refresh_token:env.MANAGER_OUTLOOK_REFRESH_TOKEN,grant_type:'refresh_token',
      scope:'https://graph.microsoft.com/Mail.ReadWrite offline_access'
    })
  });
  if (!access.access_token) throw new Error('Missing Microsoft access token');
  const call = (path, options = {}) => json('https://graph.microsoft.com/v1.0/me/'+path,{
    ...options,headers:{authorization:'Bearer '+access.access_token,
      'content-type':'application/json',prefer:'outlook.body-content-type="text"'}
  });
  if (data.action === 'email-list') {
    const query = new URLSearchParams({
      '$top':'8','$select':'id,subject,from,receivedDateTime,bodyPreview,categories'
    });
    if (data.query) query.set('$search','"'+data.query.replace(/["\\]/g,' ')+'"');
    else query.set('$orderby','receivedDateTime desc');
    const entries = await call('mailFolders/inbox/messages?'+query);
    return entries.value ?? [];
  }
  if (data.action === 'email-read') {
    const message = await call('messages/'+encodeURIComponent(data.id)+'?'+new URLSearchParams({
      '$select':'id,subject,from,toRecipients,receivedDateTime,body,categories'
    }));
    return {...message,body:{contentType:message.body?.contentType,content:message.body?.content?.slice(0,12000)}};
  }
  if (data.action === 'email-label') {
    const path = 'messages/'+encodeURIComponent(data.id);
    const existing = await call(path+'?$select=categories');
    const categories = [...new Set([...(existing.categories ?? []),data.label])];
    return call(path,{method:'PATCH',body:JSON.stringify({categories})})
      .then(result=>({id:result.id,categories:result.categories}));
  }
  return call('messages',{method:'POST',body:JSON.stringify({
    subject:data.subject,body:{contentType:'Text',content:data.note},toRecipients:[{emailAddress:{address:data.to}}]
  })}).then(result=>({id:result.id,isDraft:result.isDraft,webLink:result.webLink}));
}

export async function webSearch(env,query) {
  let records;
  if (env.GOOGLE_SEARCH_API_KEY && env.GOOGLE_SEARCH_ENGINE_ID) {
    const url = new URL('https://www.googleapis.com/customsearch/v1');
    url.search = new URLSearchParams({key:env.GOOGLE_SEARCH_API_KEY,cx:env.GOOGLE_SEARCH_ENGINE_ID,q:query,num:'8'});
    const response = await json(url);
    records = (response.items ?? []).map(row=>({title:row.title,url:row.link,description:row.snippet}));
  } else {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.search = new URLSearchParams({q:query,count:'8',safesearch:'moderate'});
    const response = await json(url,{headers:{'X-Subscription-Token':env.BRAVE_SEARCH_TOKEN}});
    records = response.web?.results ?? [];
  }
  return records.slice(0,8).flatMap(({title,url,description}) => {
    try {
      const destination = new URL(url);
      if (destination.protocol !== 'https:' || destination.username || destination.password) return [];
      return [{title:String(title ?? '').slice(0,200),url:destination.href,description:String(description ?? '').slice(0,400)}];
    } catch { return []; }
  });
}

export async function upcomingEvents(env, now = new Date()) {
  const access = await json('https://oauth2.googleapis.com/token',{
    method:'POST',body:new URLSearchParams({
      client_id:env.MANAGER_GOOGLE_CALENDAR_CLIENT_ID,client_secret:env.MANAGER_GOOGLE_CALENDAR_CLIENT_SECRET,
      refresh_token:env.MANAGER_GOOGLE_CALENDAR_REFRESH_TOKEN,grant_type:'refresh_token'
    })
  });
  if (!access.access_token) throw new Error('Missing Google access token');
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.search = new URLSearchParams({timeMin:now.toISOString(),
    timeMax:new Date(+now+14*86400000).toISOString(),maxResults:'20',singleEvents:'true',orderBy:'startTime',
    fields:'items(summary,start,end,status,htmlLink)'});
  const result = await json(url,{headers:{authorization:'Bearer '+access.access_token}});
  return result.items ?? [];
}
