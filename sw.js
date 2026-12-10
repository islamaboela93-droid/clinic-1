const C="clinic-v47";
const IDX="./index.html";
const MARK=/<meta name="cx-build" content="/;
const ASSETS=["./index.html","./manifest.webmanifest","./cx-config.js","./cx-sync.js","./cx-sync.js?v=26"];
const FALLBACK='<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>عيادتي</title><body style="font-family:system-ui,sans-serif;background:#0E2B33;color:#fff;display:flex;flex-direction:column;justify-content:center;align-items:center;height:100vh;margin:0;gap:14px;padding:20px;text-align:center"><p style="font-size:19px;font-weight:800;margin:0">مفيش نت ومفيش نسخة محفوظة</p><p style="font-size:14px;opacity:.85;margin:0">افتح النت واضغط إعادة تحميل. بياناتك زي ما هي.</p><button onclick="location.replace(location.href.split(\'#\')[0].split(\'?\')[0]+\'?r=\'+Date.now())" style="padding:16px 26px;border:none;border-radius:14px;background:#0F8B8D;color:#fff;font-weight:800;font-size:16px">إعادة تحميل</button></body></html>';
function isIndex(u){return u.pathname==="/"||u.pathname.endsWith("/index.html")}
function goodHead(t){return MARK.test(t||"")}
async function precache(){
  const c=await caches.open(C);
  for(const u of ASSETS){
    const res=await fetch(new Request(u,{cache:"reload"}));
    if(!res||res.status!==200)throw new Error("precache "+u+" -> "+(!res?"none":res.status));
    const txt=await res.clone().text();
    if(u.indexOf("index.html")>=0){if(!goodHead(txt)||txt.length<100000)throw new Error("index incomplete "+txt.length)}
    else if(!txt||txt.length<20)throw new Error("empty asset "+u);
    await c.put(u,new Response(txt,{status:200,statusText:"OK",headers:{"Content-Type":res.headers.get("content-type")||"text/plain; charset=utf-8"}}));
  }
  return true;
}
self.addEventListener("install",e=>{e.waitUntil(precache().then(()=>self.skipWaiting()))});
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
    if(!res||res.status!==200)throw new Error("status");
    const cl=+(res.headers.get("content-length")||0);
    if(isIdx&&cl&&cl<100000)throw new Error("short length "+cl);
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
      if(isIdx&&!goodHead(buf))throw new Error("no marker");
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
      if(res&&res.status===200&&!/text\/html/i.test(ct)){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp)).catch(()=>{})}
      return res;
    }).catch(()=>caches.match(r).then(m=>m||Response.error()))
  );
});
