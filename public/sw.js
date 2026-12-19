const cacheName='warmroute-shell-v1';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  const html=await fetch('/',{cache:'reload'});
  const text=await html.clone().text();
  await cache.addAll(['/app.webmanifest','/icon192.png','/icon512.png','/winter-donations.webp',
    ...Array.from(text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),m=>m[1])]);
  await cache.put('/',html);
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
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
