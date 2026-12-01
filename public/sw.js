const VERSION = '__BUILD_ID__'
const SHELL = 'chalo-shell-' + VERSION
const ASSETS = 'chalo-assets-' + VERSION
const APP = ['/', '/manifest.webmanifest', '/brand/chalo-icon.svg', '/brand/chalo-logo.svg', '/favicon.svg']
const STATIC = '__STATIC_ASSETS__'
self.addEventListener('install', event => {
  event.waitUntil(Promise.all([
    caches.open(SHELL).then(cache => cache.addAll(APP)),
    caches.open(ASSETS).then(cache => cache.addAll(JSON.parse(STATIC))),
  ]))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== SHELL && key !== ASSETS).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
function timeoutFetch(request, milliseconds = 3000) { return Promise.race([fetch(request), new Promise((_, reject) => setTimeout(() => reject(new Error('network timeout')), milliseconds))]) }
self.addEventListener('fetch', event => { const request=event.request; if(request.method!=='GET')return; const url=new URL(request.url); if(url.protocol!=='https:'&&url.protocol!=='http:')return; if(url.origin!==self.location.origin)return; if(request.mode==='navigate'||request.destination==='document'){event.respondWith(timeoutFetch(request).then(response=>{if(response.ok)caches.open(SHELL).then(cache=>cache.put(request,response.clone()));return response}).catch(()=>caches.match(request).then(cached=>cached||caches.match('/'))));return} if(url.pathname.startsWith('/_next/static/')){event.respondWith(caches.open(ASSETS).then(cache=>cache.match(request).then(cached=>cached||fetch(request).then(response=>{if(response.ok)cache.put(request,response.clone());return response}))));return} event.respondWith(caches.open(ASSETS).then(cache=>cache.match(request).then(cached=>{const network=fetch(request).then(response=>{if(response.ok)cache.put(request,response.clone());return response});return cached||network}))) })
self.addEventListener('message', event => { if(event.data==='SKIP_WAITING')self.skipWaiting() })
