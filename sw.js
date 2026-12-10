const C="clinic-v46";
const IDX="./index.html";
const MARK=/<meta name="cx-build" content="/;
const FALLBACK='<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>عيادتي</title><body style="font-family:system-ui,sans-serif;background:#0E2B33;color:#fff;display:flex;flex-direction:column;justify-content:center;align-items:center;height:100vh;margin:0;gap:14px;padding:20px;text-align:center"><p style="font-size:19px;font-weight:800;margin:0">مفيش نت ومفيش نسخة محفوظة</p><p style="font-size:14px;opacity:.85;margin:0">افتح النت واضغط إعادة تحميل. بياناتك زي ما هي.</p><button onclick="location.replace(location.href.split(\'#\')[0].split(\'?\')[0]+\'?r=\'+Date.now())" style="padding:16px 26px;border:none;border-radius:14px;background:#0F8B8D;color:#fff;font-weight:800;font-size:16px">إعادة تحميل</button></body></html>';

function isIndex(u){return u.pathname==="/"||u.pathname.endsWith("/index.html")}
function goodHead(txt){return MARK.test(txt||"")}
async function cacheIndex(){
  const res=await fetch(new Request(IDX,{cache:"reload"}));
  if(!res||!res.ok||res.status!==200)throw new Error("precache status "+(!res?"none":res.status));
  const txt=await res.clone().text();
  if(!goodHead(txt)||txt.length<100000)throw new Error("precache incomplete ("+txt.length+")");
  const c=await caches.open(C);
  await c.put(IDX,new Response(txt,{status:200,statusText:"OK",headers:{"Content-Type":"text/html; charset=utf-8"}}));
  return txt.length;
}
self.addEventListener("install",e=>{
  e.waitUntil(cacheIndex().then(()=>self.skipWaiting()));
});
self.addEventListener("activate",e=>{
  e.waitUntil((async()=>{
    let ok=false;
    try{const c=await caches.open(C);const m=await c.match(IDX);if(m&&m.ok){const t=await m.clone().text();ok=goodHead(t)&&t.length>100000}}catch(x){}
    if(ok){const ks=await caches.keys();await Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))}
    await self.clients.claim();
  })());
});
async function fromCache(){try{const c=await caches.open(C);const m=await c.match(IDX);if(m)return m}catch(x){}try{const m=await caches.match(IDX);if(m)return m}catch(x){}return new Response(FALLBACK,{status:200,headers:{"Content-Type":"text/html; charset=utf-8"}})}
async function nav(req,isIdx){
  try{
    const res=await fetch(new Request(req,{cache:"reload"}));
    if(!res||!res.ok||res.status!==200)throw new Error("status");
    const cl=+(res.headers.get("content-length")||0);
    if(isIdx&&cl&&cl<100000)throw new Error("short content-length "+cl);
    if(res.body&&res.body.getReader&&typeof TextDecoder!=="undefined"){
      const rd=res.clone().body.getReader(),dec=new TextDecoder();
      let buf="",n=0;
      while(n<8&&buf.length<40000){
        const x=await rd.read();n++;
        if(x.value)buf+=dec.decode(x.value,{stream:true});
        if(x.done)break;
        if(goodHead(buf))break;
      }
      try{rd.cancel()}catch(x){}
      if(isIdx&&!goodHead(buf))throw new Error("no build marker");
    }
    return res;
  }catch(x){return fromCache()}
}
self.addEventListener("fetch",e=>{
  const r=e.request;
  if(r.method!=="GET")return;
  let u;try{u=new URL(r.url)}catch(x){return}
  if(u.origin!==location.origin)return;
  if(r.mode==="navigate"){e.respondWith(nav(r,isIndex(u)));return}
  e.respondWith(
    fetch(new Request(r,{cache:"reload"})).then(res=>{
      const ct=(res&&res.headers&&res.headers.get("content-type"))||"";
      if(res&&res.status===200&&!/text\/html/i.test(ct)){
        const cp=res.clone();
        caches.open(C).then(c=>c.put(r,cp)).catch(()=>{});
      }
      return res;
    }).catch(()=>caches.match(r).then(m=>m||Response.error()))
  );
});
