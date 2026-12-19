const cacheName='warmroute-shell-v2';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  const html=await fetch('/',{cache:'reload'});
  const text=await html.clone().text();
  await cache.addAll(['/app.webmanifest','/icon192.png','/icon512.png',
    ...Array.from(text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),m=>m[1])]);
  await cache.put('/',html);
})()));
// Drop shells from older releases, so a phone never mixes two versions of the app.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('warmroute-shell-')&&name!==cacheName)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return;
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    try {
      const result=await fetch(event.request);
      if(result.ok)await cache.put(event.request,result.clone());
      return result;
    } catch {return await cache.match(event.request) || Response.error();}
  })());
});
// Web Push: show every message that arrives, then open the drive when it is tapped.
self.addEventListener('push',event=>{
  let data={};
  try{data=event.data.json()}catch{}
  event.waitUntil(self.registration.showNotification(data.title||'WarmRoute',{
    body:data.body||'Open WarmRoute to see what changed.',tag:data.tag,icon:'/icon192.png',badge:'/icon192.png',
    data:{url:typeof data.url==='string'&&data.url.startsWith('/')?data.url:'/'},
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  let url='/';
  try {
    const target=new URL(event.notification.data?.url||'/',location.origin);
    if(target.origin===location.origin)url=target.href;
  } catch {}
  event.waitUntil((async()=>{
    for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})){
      if(new URL(client.url).origin!==location.origin)continue;
      await client.focus();
      if('navigate' in client)await client.navigate(url).catch(()=>{});
      return;
    }
    await self.clients.openWindow(url);
  })());
});
