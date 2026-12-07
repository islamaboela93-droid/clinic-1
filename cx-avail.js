/* ==========================================================================
   cx-avail.js - ينشر الأوقات المشغولة لصفحة الحجز الأونلاين
   - بيقرا مواعيد التطبيق (اللي لسه ماحصلتش) وينشر تاريخ + وقت بس في avail/all.
   - مفيش أي بيانات عيانين: لا أسماء ولا أرقام ولا أسباب.
   - لو المزامنة مش شغالة أو الجهاز لسه فاضي، ما بيكتبش حاجة (صفحة الحجز بترجع
     تعرض كل الأوقات زي الأول، والدكتور بيأكد بنفسه).
   ========================================================================== */
(function () {
  "use strict";
  if (window.CxAvail) return;
  var FB = "https://www.gstatic.com/firebasejs/10.14.1/";
  var KEY = "clinic:availpub", HOR = 90;
  var last = null, db = null, fs = null, busy = false;
  try { last = localStorage.getItem(KEY); } catch (e) {}
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function data() { try { var a = window.__cxApi; return a && a.get ? a.get() : null; } catch (e) { return null; } }
  function synced() {
    try { var s = window.CxSync && window.CxSync.get ? window.CxSync.get() : null; return !!(s && s.s === "ok"); }
    catch (e) { return false; }
  }
  function build() {
    var d = data(); if (!d) return null;
    var appts = d.appointments || [], ps = d.patients || [];
    /* جهاز لسه ما نزّلش البيانات: ما نكتبش "كله فاضي" */
    if (!appts.length && !ps.length) return null;
    var today = ymd(new Date()), out = {};
    var lim = new Date(); lim.setHours(23, 59, 0, 0); lim.setDate(lim.getDate() + HOR);
    var limS = ymd(lim);
    appts.forEach(function (a) {
      if (!a || a.done) return;
      var dt = String(a.date || "").slice(0, 10), t = String(a.time || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || dt < today || dt > limS) return;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return;
      var arr = out[dt] || (out[dt] = []);
      if (arr.indexOf(t) < 0) arr.push(t);
    });
    Object.keys(out).forEach(function (k) { out[k].sort(); });
    return JSON.stringify(out);
  }
  function publish() {
    if (busy || !db || !fs || !synced()) return;
    var j = build(); if (j === null || j === last) return;
    busy = true;
    fs.setDoc(fs.doc(db, "avail", "all"), { j: j, ts: Date.now() }).then(function () {
      last = j; try { localStorage.setItem(KEY, j); } catch (e) {}
    }).catch(function () {}).then(function () { busy = false; });
  }
  function boot() {
    if (db) { publish(); return; }
    Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-firestore.js")]).then(function (m) {
      var app; try { app = m[0].getApp(); } catch (e) { app = m[0].initializeApp(window.CX_FB || {}); }
      fs = m[1]; db = m[1].getFirestore(app); publish();
    }).catch(function () {});
  }
  setInterval(publish, 20000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) publish(); });
  window.addEventListener("online", function () { publish(); });
  window.addEventListener("cx-api", function () { setTimeout(boot, 2500); setTimeout(publish, 4000); });
  setTimeout(boot, 3000);
  window.CxAvail = { publish: publish, _t: { build: build } };
})();
