const build='1797216864',cacheName='venture13dec-'+build;
const base=self.registration.scope;
const shell=['./','review.css?v='+build,'review.js?v='+build,'config.js?v='+build,'feed.json?v='+build].map(x=>new URL(x,base).href);
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const cache=await caches.open(cacheName);
 await cache.addAll(shell.map(url=>new Request(url,{cache:'reload'})));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith('venture13dec-')&&name!==cacheName)await caches.delete(name);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const r=e.request;
 if(r.method!=='GET'||!r.url.startsWith(base))return;
 const grid=r.url.startsWith(base+'thumbs/'),home=r.mode==='navigate'&&new URL(r.url).pathname===new URL(base).pathname;
 if(!grid&&!home&&!shell.includes(r.url))return;
 e.respondWith((async()=>{
  const c=await caches.open(cacheName),key=home?base:r.url,stored=await c.match(key);
  if(stored&&!home)return stored;
  try{
   const res=await fetch(r);
   if(res.ok&&grid)e.waitUntil(c.put(key,res.clone()).catch(()=>{}));
   return !res.ok&&stored?stored:res;
  }catch(e){if(stored)return stored;throw e}
 })());
});
