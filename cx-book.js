/* ==========================================================================
   cx-book.js - الحجز أونلاين + طلبات الحجز + تذكيرات بكرة (c27)
   - طلبات الحجز بتوصل واتساب (والطلب فيه كود). الدكتور بيلصق الرسالة هنا أو الطلب بيوصل لوحده
     لو مجموعة bookreq في Firestore بتقبل الكتابة (اختياري).
   - مفيش حاجة بتتحجز غير لما الدكتور يضغط «قبول».
   - التذكيرات: زر واتساب بنص جاهز لكل موعد بكرة. التطبيق ما بيبعتش حاجة لوحده.
   ========================================================================== */
(function () {
  "use strict";
  if (window.CxBook) return;

  var CLINIC_WA = "201151726789";
  var DEF = { days: [6, 1, 3, 4], from: "17:00", to: "22:00", slot: 30, horizon: 14 };
  var REASONS = ["كشف", "خلع", "تنظيف", "أخرى"];
  var WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  var MN = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

  /* ---------------------------- أدوات ---------------------------- */
  function $(t, c, txt) { var e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function shift(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return ymd(d); }
  function parseD(s) { var p = String(s || "").slice(0, 10).split("-"); if (p.length !== 3) return null; var d = new Date(+p[0], +p[1] - 1, +p[2], 12); return isNaN(d.getTime()) ? null : d; }
  function dlabel(s) { var d = parseD(s); return d ? WD[d.getDay()] + " " + d.getDate() + " " + MN[d.getMonth()] : String(s || ""); }
  function mins(t) { var p = String(t).split(":"); return (+p[0]) * 60 + (+p[1]); }
  function hhmm(m) { return pad(Math.floor(m / 60)) + ":" + pad(m % 60); }
  function t12(t) { if (!/^\d{1,2}:\d{2}$/.test(String(t || ""))) return String(t || ""); var m = mins(t), h = Math.floor(m / 60), mm = m % 60; return (h % 12 === 0 ? 12 : h % 12) + ":" + pad(mm) + " " + (h >= 12 ? "م" : "ص"); }
  function newId() { return Math.random().toString(36).slice(2, 10); }
  function clip(s, n) { return String(s == null ? "" : s).replace(/[\r\n]+/g, " ").trim().slice(0, n); }
  function waPhone(p) {
    var d = String(p || "").replace(/[٠-٩]/g, function (c) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(c)); }).replace(/[^\d]/g, "");
    if (!d) return "";
    if (d.indexOf("0020") === 0) d = d.slice(4);
    else if (d.indexOf("20") === 0 && d.length >= 12) d = d.slice(2);
    else if (d.charAt(0) === "0") d = d.slice(1);
    if (d.length === 10 && d.charAt(0) === "1") d = "20" + d;
    return d;
  }
  function openWA(phone, text) {
    var d = waPhone(phone);
    window.open("https://wa.me/" + (d ? d : "") + "?text=" + encodeURIComponent(text), "_blank");
  }
  function api() { return window.__cxApi || null; }
  function D() { try { var a = api(); var d = a && a.get && a.get(); if (d && d.patients) return d; } catch (e) {} return { patients: [], appointments: [] }; }
  function upd(fn) {
    var a = api(); if (!a || typeof a.set !== "function") return false;
    a.set(function (prev) { var next = {}, k; for (k in prev) next[k] = prev[k]; var r = fn(next); return r || next; });
    setTimeout(function () { if (sheet) render(); }, 120);
    return true;
  }
  function settings() {
    var s = D().bookSettings || {}, o = {};
    o.days = Array.isArray(s.days) && s.days.length ? s.days.map(Number).filter(function (x) { return x >= 0 && x <= 6; }) : DEF.days.slice();
    if (!o.days.length) o.days = DEF.days.slice();
    o.from = /^\d{2}:\d{2}$/.test(s.from || "") ? s.from : DEF.from;
    o.to = /^\d{2}:\d{2}$/.test(s.to || "") ? s.to : DEF.to;
    o.slot = Math.max(10, Math.min(120, parseInt(s.slot, 10) || DEF.slot));
    o.horizon = Math.max(1, Math.min(60, parseInt(s.horizon, 10) || DEF.horizon));
    return o;
  }
  function slotTimes(s) { var out = []; for (var m = mins(s.from); m + s.slot <= mins(s.to); m += s.slot) out.push(hhmm(m)); return out; }
  function clinicName() { return "عيادة د. إسلام أبو العلا"; }
  function bookingLink() {
    var s = settings(), base = location.href.split("#")[0].split("?")[0].replace(/[^\/]*$/, "");
    return base + "booking.html?d=" + s.days.join(",") + "&f=" + s.from + "&t=" + s.to + "&s=" + s.slot + "&h=" + s.horizon;
  }
  function reqs() { return dedupeById(D().bookReqs); }
  function pendingCount() { return reqs().filter(function (r) { return r.status === "pending"; }).length; }
  function tomorrowList() {
    var d = D(), t = shift(1);
    return (d.appointments || []).filter(function (a) { return a.date === t && !a.done && (d.patients || []).some(function (p) { return p.id === a.patientId; }); })
      .sort(function (a, b) { return String(a.time || "") < String(b.time || "") ? -1 : 1; });
  }
  function patById(id) { var ps = D().patients || []; for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i]; return null; }
  function patByPhone(ph) {
    var w = waPhone(ph); if (!w) return null; var ps = D().patients || [];
    for (var i = 0; i < ps.length; i++) if (waPhone(ps[i].phone) === w) return ps[i];
    return null;
  }
  /* منع تكرار العيان: نقارن التليفون بعد التنظيف، ولو مفيش تليفون نقارن الاسم */
  function localPhone(ph) {
    var w = waPhone(ph);
    return (w.indexOf("20") === 0 && w.length === 12) ? "0" + w.slice(2) : w;
  }
  function nname(x) {
    return String(x || "").replace(/[\u064B-\u0652\u0640]/g, "").replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
      .replace(/\u0649/g, "\u064A").replace(/\u0629/g, "\u0647")
      .replace(/[^\u0621-\u064A0-9a-zA-Z]/g, "").toLowerCase();
  }
  function similarPatients(r) {
    var ps = D().patients || [], n = nname(r.name), out = [];
    if (n.length < 3) return out;
    for (var i = 0; i < ps.length; i++) {
      var pn = nname(ps[i].name); if (pn.length < 3) continue;
      var exact = pn === n;
      var near = !exact && n.length >= 5 && pn.length >= 5 && (pn.indexOf(n) >= 0 || n.indexOf(pn) >= 0);
      if (exact || near) out.push({ p: ps[i], exact: exact });
    }
    out.sort(function (a, b) { return (b.exact ? 1 : 0) - (a.exact ? 1 : 0); });
    return out.slice(0, 6);
  }

  /* ---------------------------- استقبال الطلبات ---------------------------- */
  function cleanReq(o, src) {
    var r = {
      id: clip(o.id, 40), name: clip(o.name, 60), phone: clip(o.phone, 20), date: clip(o.date, 10), time: clip(o.time, 5),
      reason: REASONS.indexOf(o.reason) >= 0 ? o.reason : "أخرى", note: clip(o.note, 100), status: "pending", created: clip(o.created, 40) || new Date().toISOString(), src: src
    };
    if (!r.id || !r.name || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.time)) return null;
    return r;
  }
  function dedupeById(arr) {
    var seen = {}, out = [];
    (arr || []).forEach(function (r) { if (r && !seen[r.id]) { seen[r.id] = 1; out.push(r); } });
    return out;
  }
  function ingest(list, src) {
    var fresh = [], seen = {};
    list.forEach(function (o) { var r = cleanReq(o, src); if (r && !seen[r.id]) { seen[r.id] = 1; fresh.push(r); } });
    var cur = reqs(), have = {};
    cur.forEach(function (r) { have[r.id] = 1; });
    var hasDup = dedupeById(cur).length !== cur.length;
    var add = fresh.filter(function (r) { return !have[r.id]; });
    if (!add.length && !hasDup) return 0;
    var added = 0;
    upd(function (d) {
      var ex = {}; (d.bookReqs || []).forEach(function (r) { ex[r.id] = 1; });
      var really = add.filter(function (r) { return !ex[r.id]; });
      added = really.length;
      d.bookReqs = dedupeById((d.bookReqs || []).concat(really)).slice(-300);
    });
    return add.length;
  }
  function parsePasted(text) {
    var out = [], re = /BK\|([^|\n]*)\|(\d{4}-\d{2}-\d{2})\|(\d{2}:\d{2})\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)\|([^\n]*)/g, m;
    while ((m = re.exec(String(text || "")))) out.push({ id: m[1].trim(), date: m[2], time: m[3], name: m[4].trim(), phone: m[5].trim(), reason: m[6].trim(), note: m[7].trim() });
    return out;
  }

  /* Firestore (اختياري): لو القواعد بتسمح بيقرأ bookreq، لو لأ بيسكت */
  var fsState = "off", fsApi = null, fsUnsub = null, fsStarted = false;
  function startFS() {
    if (fsStarted) return; fsStarted = true;
    try {
      var FB = "https://www.gstatic.com/firebasejs/10.14.1/";
      Promise.all([import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-firestore.js")]).then(function (m) {
        var app = m[0].getApp(), auth = m[1].getAuth(app), fs = m[2], db = fs.getFirestore(app);
        fsApi = { fs: fs, db: db };
        m[1].onAuthStateChanged(auth, function (u) {
          if (!u || fsUnsub) return;
          fsUnsub = fs.onSnapshot(fs.collection(db, "bookreq"), function (s) {
            fsState = "ok";
            var arr = []; s.forEach(function (doc) { var x = doc.data() || {}; x.id = doc.id; if (x.status === "pending") arr.push(x); });
            ingest(arr, "fs"); refreshBadge();
          }, function () { fsState = "denied"; fsUnsub = null; });
        });
      }).catch(function () { fsState = "off"; });
    } catch (e) {}
  }
  function fsMark(id, status) {
    try { if (fsApi && fsState === "ok") fsApi.fs.updateDoc(fsApi.fs.doc(fsApi.db, "bookreq", id), { status: status }).catch(function () {}); } catch (e) {}
  }
  window.addEventListener("cx-api", function () { setTimeout(startFS, 1500); });
  if (window.__cxApi) setTimeout(startFS, 1500);

  /* ---------------------------- الشكل ---------------------------- */
  var CSS = ""
    + ".cxbk-sheet{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;background:#E9F3F2;color:#10303A;font-family:'Cairo','Segoe UI',Tahoma,sans-serif;direction:rtl}"
    + ".cxbk-head{display:flex;align-items:center;gap:10px;padding:14px 16px;background:#10303A;color:#fff;flex:0 0 auto}"
    + ".cxbk-head h2{font-size:17px;font-weight:800;margin:0;flex:1}"
    + ".cxbk-x{background:rgba(255,255,255,.12);border:none;color:#fff;width:36px;height:36px;border-radius:12px;font-size:18px;cursor:pointer}"
    + ".cxbk-tabs{display:flex;gap:6px;padding:10px 12px 0;background:#10303A;flex:0 0 auto}"
    + ".cxbk-tab{flex:1;border:none;border-radius:12px 12px 0 0;padding:10px 4px;font-family:inherit;font-weight:800;font-size:13px;background:rgba(255,255,255,.1);color:#CFE6E5;cursor:pointer}"
    + ".cxbk-tab.on{background:#E9F3F2;color:#10303A}"
    + ".cxbk-body{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;-webkit-overflow-scrolling:touch}"
    + ".cxbk-card{background:#fff;border-radius:16px;padding:12px 14px;box-shadow:0 4px 14px -8px rgba(16,48,58,.25)}"
    + ".cxbk-card h3{margin:0 0 4px;font-size:16px;font-weight:800}"
    + ".cxbk-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}"
    + ".cxbk-b{flex:1;min-width:90px;border:none;border-radius:12px;padding:11px 8px;font-family:inherit;font-weight:800;font-size:14px;cursor:pointer;background:#DDEEEC;color:#0B6B6D}"
    + ".cxbk-b.p{background:#0F8B8D;color:#fff}.cxbk-b.d{background:#FBE3E1;color:#B3261E}.cxbk-b.g{background:#E3F5E8;color:#1B7A43}"
    + ".cxbk-m{font-size:13px;color:#5E7B82;margin:2px 0 0;line-height:1.6}"
    + ".cxbk-w{font-size:13px;color:#B9700F;font-weight:700;margin:6px 0 0}"
    + ".cxbk-in{width:100%;border:1.5px solid #D3E2E1;border-radius:12px;padding:10px 12px;font-size:16px;background:#fff;font-family:inherit;color:#10303A;margin-top:6px}"
    + ".cxbk-pre{direction:ltr;text-align:left;background:#10303A;color:#DFF3F2;border-radius:12px;padding:10px 12px;font-size:12.5px;white-space:pre-wrap;word-break:break-all;margin:8px 0 0;font-family:ui-monospace,Menlo,monospace}"
    + ".cxbk-badge{display:inline-block;background:#B3261E;color:#fff;border-radius:999px;font-size:12px;padding:1px 8px;margin-inline-start:6px}"
    + ".cxbk-tag{display:inline-block;border-radius:999px;font-size:12px;font-weight:800;padding:2px 10px}"
    + ".cxbk-tag.a{background:#E3F5E8;color:#1B7A43}.cxbk-tag.r{background:#FBE3E1;color:#B3261E}.cxbk-tag.s{background:#E3F5E8;color:#1B7A43}"
    + ".cxbk-day{display:inline-flex;align-items:center;justify-content:center;width:44px;height:40px;border-radius:12px;border:1.5px solid #D3E2E1;background:#fff;font-family:inherit;font-weight:800;font-size:12px;color:#10303A;cursor:pointer}"
    + ".cxbk-day.on{background:#0F8B8D;border-color:#0F8B8D;color:#fff}";
  function injectCSS() { if (document.getElementById("cxbk-css")) return; var s = document.createElement("style"); s.id = "cxbk-css"; s.textContent = CSS; document.head.appendChild(s); }

  var sheet = null, bodyEl = null, tabsEl = null, view = "requests", editId = null, rejectId = null, pasteMsg = "", justAccepted = {}, linkPick = {};

  function refreshBadge() { if (sheet) render(); }
  function btn(txt, cls, fn) { var b = $("button", "cxbk-b" + (cls ? " " + cls : ""), txt); b.type = "button"; b.onclick = fn; return b; }

  /* ---------------------------- طلبات الحجز ---------------------------- */
  function confirmText(r) {
    return "أهلاً أ/ " + r.name + " 👋\nتم تأكيد حجزك في " + clinicName() + " يوم " + dlabel(r.date) + " الساعة " + t12(r.time) + ".\nلو حابب تغيّر الميعاد ابعتلنا. 🦷";
  }
  function rejectText(r) {
    return "أهلاً أ/ " + r.name + " 👋\nللأسف الميعاد اللي طلبته (" + dlabel(r.date) + " الساعة " + t12(r.time) + ") مش متاح.\nابعتلنا يوم وساعة تانيين يناسبوك وهنرتبه معاك. 🙏";
  }
  function setReq(id, patch) {
    upd(function (d) { d.bookReqs = (d.bookReqs || []).map(function (r) { return r.id === id ? Object.assign({}, r, patch) : r; }); });
  }
  function clashOf(r) {
    var d = D();
    return (d.appointments || []).filter(function (a) { return a.date === r.date && a.time === r.time && !a.done; })
      .map(function (a) { var p = patById(a.patientId); return p ? p.name : ""; }).filter(Boolean);
  }
  function accept(r, pid) {
    if (r.status !== "pending") return;
    var aid = newId(), linked = "";
    upd(function (d) {
      var cur = null; (d.bookReqs || []).forEach(function (x) { if (x.id === r.id) cur = x; });
      if (cur && cur.status === "accepted" && cur.apptId) return; /* اتضرب مرتين: مفيش حاجة تتكرر */
      var ps = d.patients || [], want = pid || "", i;
      if (!want) {
        var w = waPhone(r.phone), same = null;
        if (w) for (i = 0; i < ps.length; i++) if (waPhone(ps[i].phone) === w) { same = ps[i]; break; }
        if (same) want = same.id;
      }
      for (i = 0; i < ps.length; i++) if (ps[i].id === want) { linked = want; break; }
      if (!linked) {
        linked = newId();
        d.patients = [{ id: linked, name: r.name, phone: localPhone(r.phone), source: "حجز أونلاين", createdAt: ymd(new Date()) }].concat(ps);
      }
      d.appointments = (d.appointments || []).concat([{ id: aid, patientId: linked, date: r.date, time: r.time, note: "حجز أونلاين: " + r.reason + (r.note ? " - " + r.note : "") }]);
      d.bookReqs = (d.bookReqs || []).map(function (x) { return x.id === r.id ? Object.assign({}, x, { status: "accepted", apptId: aid, patientId: linked, decided: new Date().toISOString() }) : x; });
    });
    fsMark(r.id, "accepted");
    justAccepted[r.id] = 1;
    delete linkPick[r.id];
    render();
  }
  function reject(r) {
    setReq(r.id, { status: "rejected", decided: new Date().toISOString() });
    fsMark(r.id, "rejected");
    rejectId = null; render();
  }
  function slotOptions(cur) {
    var t = slotTimes(settings()); if (cur && t.indexOf(cur) < 0) t.push(cur); return t.sort();
  }
  function renderEdit(r) {
    var c = $("div", "cxbk-card");
    c.appendChild($("h3", "", "تعديل الطلب"));
    var nm = $("input", "cxbk-in"); nm.value = r.name; nm.placeholder = "الاسم";
    var ph = $("input", "cxbk-in"); ph.value = r.phone; ph.placeholder = "التليفون"; ph.type = "tel";
    var dt = $("input", "cxbk-in"); dt.type = "date"; dt.value = r.date;
    var tm = $("select", "cxbk-in"); slotOptions(r.time).forEach(function (t) { var o = $("option", "", t12(t)); o.value = t; if (t === r.time) o.selected = true; tm.appendChild(o); });
    var rs = $("select", "cxbk-in"); REASONS.forEach(function (x) { var o = $("option", "", x); o.value = x; if (x === r.reason) o.selected = true; rs.appendChild(o); });
    var nt = $("input", "cxbk-in"); nt.value = r.note || ""; nt.placeholder = "ملاحظة";
    [nm, ph, dt, tm, rs, nt].forEach(function (e) { c.appendChild(e); });
    var row = $("div", "cxbk-row");
    row.appendChild(btn("حفظ", "p", function () {
      if (nm.value.trim().length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(dt.value)) return;
      setReq(r.id, { name: clip(nm.value, 60), phone: clip(ph.value, 20), date: dt.value, time: tm.value, reason: rs.value, note: clip(nt.value, 100), edited: true });
      editId = null; render();
    }));
    row.appendChild(btn("إلغاء", "", function () { editId = null; render(); }));
    c.appendChild(row);
    return c;
  }
  function linkBox(r, pick) {
    var byPh = patByPhone(r.phone);
    if (byPh) {
      var p = $("p", "cxbk-m", "🔗 هيرتبط بالعيان: " + byPh.name + " (نفس التليفون)");
      p.style.fontWeight = "800"; pick.id = byPh.id; return p;
    }
    var sims = similarPatients(r);
    if (!sims.length) return null;
    var box = $("div", "");
    box.appendChild($("p", "cxbk-w", "⚠️ فيه عيان بنفس الاسم قبل كده. اختار عشان مايتعملش عيان مكرر:"));
    var sel = $("select", "cxbk-in");
    var o0 = $("option", "", "➕ عيان جديد"); o0.value = ""; sel.appendChild(o0);
    sims.forEach(function (s2) {
      var o = $("option", "", s2.p.name + (s2.p.phone ? " · " + s2.p.phone : ""));
      o.value = s2.p.id; sel.appendChild(o);
    });
    var first = sims[0];
    sel.value = (linkPick[r.id] !== undefined) ? linkPick[r.id] : (first.exact ? first.p.id : "");
    pick.id = sel.value;
    sel.onchange = function () { linkPick[r.id] = sel.value; pick.id = sel.value; };
    box.appendChild(sel);
    return box;
  }
  function renderReq(r) {
    if (editId === r.id && r.status === "pending") return renderEdit(r);
    var c = $("div", "cxbk-card");
    var h = $("h3", "", r.name);
    if (r.status === "accepted") h.appendChild($("span", "cxbk-tag a", " ✓ اتقبل"));
    if (r.status === "rejected") h.appendChild($("span", "cxbk-tag r", " اترفض"));
    c.appendChild(h);
    c.appendChild($("p", "cxbk-m", "📞 " + (r.phone || "-")));
    c.appendChild($("p", "cxbk-m", "📅 " + dlabel(r.date) + " - " + t12(r.time)));
    c.appendChild($("p", "cxbk-m", "🦷 " + r.reason + (r.note ? " - " + r.note : "") + (r.edited ? " (معدّل)" : "")));
    var row = $("div", "cxbk-row");
    var pick = { id: "" };
    if (r.status === "pending") {
      var lb = linkBox(r, pick);
      if (lb) c.appendChild(lb);
      var cl = clashOf(r);
      if (cl.length) c.appendChild($("p", "cxbk-w", "⚠️ فيه موعد في نفس الساعة: " + cl.join("، ")));
      if (!settings().days.some(function (x) { var d = parseD(r.date); return d && d.getDay() === x; })) c.appendChild($("p", "cxbk-w", "⚠️ اليوم ده خارج أيام الشغل في الإعدادات."));
      if (rejectId === r.id) {
        c.appendChild($("p", "cxbk-w", "تأكيد رفض الطلب؟"));
        row.appendChild(btn("أيوه ارفض", "d", function () { reject(r); }));
        row.appendChild(btn("لأ", "", function () { rejectId = null; render(); }));
      } else {
        row.appendChild(btn("✅ قبول", "g", function () { if (pick.busy) return; pick.busy = 1; accept(r, pick.id); }));
        row.appendChild(btn("✏️ تعديل", "", function () { editId = r.id; render(); }));
        row.appendChild(btn("❌ رفض", "d", function () { rejectId = r.id; render(); }));
      }
    } else if (r.status === "accepted") {
      var lp = r.patientId ? patById(r.patientId) : null;
      if (lp) { var pl = $("p", "cxbk-m", "🔗 العيان: " + lp.name); pl.style.fontWeight = "800"; c.appendChild(pl); }
      row.appendChild(btn("📲 ابعت التأكيد واتساب", "p", function () { openWA(r.phone, confirmText(r)); }));
      if (justAccepted[r.id]) c.appendChild($("p", "cxbk-m", "الموعد اتضاف في المواعيد. التأكيد جاهز، اضغط وابعته."));
    } else {
      row.appendChild(btn("📲 ابعت اعتذار واتساب", "", function () { openWA(r.phone, rejectText(r)); }));
    }
    c.appendChild(row);
    return c;
  }
  function renderRequests() {
    var all = reqs().slice().sort(function (a, b) { return String(b.created) < String(a.created) ? -1 : 1; });
    var pend = all.filter(function (r) { return r.status === "pending"; }).sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : 1; });
    var done = all.filter(function (r) { return r.status !== "pending"; }).slice(0, 15);
    var pc = $("div", "cxbk-card");
    pc.appendChild($("h3", "", "➕ إضافة طلب من رسالة واتساب"));
    pc.appendChild($("p", "cxbk-m", "الطلب بيوصلك على واتساب ومعاه سطر «كود الطلب». انسخ الرسالة والصقها هنا."));
    var ta = $("textarea", "cxbk-in"); ta.rows = 3; ta.placeholder = "الصق رسالة الطلب هنا"; ta.style.resize = "vertical";
    pc.appendChild(ta);
    var row = $("div", "cxbk-row");
    var go = function (txt) {
      var found = parsePasted(txt);
      if (!found.length) { pasteMsg = "مفيش كود طلب في النص ده."; render(); return; }
      var n = ingest(found, "wa");
      pasteMsg = n ? ("اتضاف " + n + " طلب ✓") : "الطلب ده موجود قبل كده.";
      render();
    };
    row.appendChild(btn("إضافة", "p", function () { go(ta.value); }));
    if (navigator.clipboard && navigator.clipboard.readText) row.appendChild(btn("📋 لصق وإضافة", "", function () { navigator.clipboard.readText().then(go).catch(function () { pasteMsg = "المتصفح منع اللصق. الصق في الخانة واضغط إضافة."; render(); }); }));
    pc.appendChild(row);
    if (pasteMsg) pc.appendChild($("p", "cxbk-m", pasteMsg));
    if (fsState === "ok") pc.appendChild($("p", "cxbk-m", "✓ الطلبات الجاية من الصفحة بتظهر هنا لوحدها."));
    bodyEl.appendChild(pc);
    if (!pend.length) bodyEl.appendChild($("div", "cxbk-card", "مفيش طلبات جديدة دلوقتي."));
    pend.forEach(function (r) { bodyEl.appendChild(renderReq(r)); });
    if (done.length) {
      var t = $("p", "cxbk-m", "آخر الطلبات اللي اتعامل معاها"); t.style.fontWeight = "800"; bodyEl.appendChild(t);
      done.forEach(function (r) { bodyEl.appendChild(renderReq(r)); });
    }
  }

  /* ---------------------------- تذكيرات بكرة ---------------------------- */
  function remindText(a, p) {
    return "أهلاً أ/ " + p.name + " 👋\nبنفكرك بميعادك في " + clinicName() + " بكرة " + dlabel(a.date) + " الساعة " + t12(a.time) + ".\nلو مش هتقدر تيجي ابعتلنا عشان نعدّل الميعاد. 🦷";
  }
  function renderReminders() {
    var list = tomorrowList(), sent = D().remSent || {};
    var head = $("div", "cxbk-card");
    head.appendChild($("h3", "", "مواعيد بكرة - " + dlabel(shift(1))));
    var left = list.filter(function (a) { return !sent[a.id + "|" + a.date]; }).length;
    head.appendChild($("p", "cxbk-m", list.length ? (list.length + " موعد، لسه " + left + " ماتبعتلهمش تذكير. التطبيق مابيبعتش لوحده: كل زرار بيفتح واتساب برسالة جاهزة وانت اللي بتبعت.") : "مفيش مواعيد بكرة."));
    bodyEl.appendChild(head);
    list.forEach(function (a) {
      var p = patById(a.patientId) || { name: "" }, key = a.id + "|" + a.date, isSent = !!sent[key];
      var c = $("div", "cxbk-card");
      var h = $("h3", "", t12(a.time) + " - " + p.name);
      if (isSent) h.appendChild($("span", "cxbk-tag s", " ✓ اتبعت"));
      c.appendChild(h);
      c.appendChild($("p", "cxbk-m", "📞 " + (p.phone || "مفيش رقم")));
      if (a.note) c.appendChild($("p", "cxbk-m", "📝 " + a.note));
      var row = $("div", "cxbk-row");
      if (waPhone(p.phone)) row.appendChild(btn("📲 ذكّره واتساب", "p", function () { openWA(p.phone, remindText(a, p)); }));
      else c.appendChild($("p", "cxbk-w", "⚠️ العيان ده مفيش له رقم تليفون."));
      row.appendChild(btn(isSent ? "↩️ ماتبعتش" : "✓ اتبعت", isSent ? "" : "g", function () {
        upd(function (d) { var m = Object.assign({}, d.remSent || {}); if (isSent) delete m[key]; else m[key] = new Date().toISOString(); d.remSent = m; });
        render();
      }));
      c.appendChild(row);
      bodyEl.appendChild(c);
    });
  }

  /* ---------------------------- إعدادات الحجز ---------------------------- */
  var RULES = "match /bookreq/{id} {\n  allow create: if request.resource.data.status == 'pending';\n  allow read, update, delete: if request.auth != null;\n}";
  function saveSettings(patch) {
    upd(function (d) { d.bookSettings = Object.assign({}, settings(), patch); });
    render();
  }
  function copy(txt, label) {
    var done = function () { pasteMsg = label + " اتنسخ ✓"; render(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done).catch(function () { pasteMsg = "انسخه بإيدك من المربع."; render(); });
    else { pasteMsg = "انسخه بإيدك من المربع."; render(); }
  }
  function renderSettings() {
    var s = settings();
    var c = $("div", "cxbk-card");
    c.appendChild($("h3", "", "أيام وساعات الحجز"));
    var dr = $("div", "cxbk-row");
    [6, 0, 1, 2, 3, 4, 5].forEach(function (n) {
      var b = $("button", "cxbk-day" + (s.days.indexOf(n) >= 0 ? " on" : ""), WD[n].replace("ال", "")); b.type = "button";
      b.onclick = function () { var x = s.days.slice(); var i = x.indexOf(n); if (i >= 0) { if (x.length > 1) x.splice(i, 1); } else x.push(n); saveSettings({ days: x }); };
      dr.appendChild(b);
    });
    c.appendChild(dr);
    var f = $("input", "cxbk-in"); f.type = "time"; f.value = s.from;
    var t = $("input", "cxbk-in"); t.type = "time"; t.value = s.to;
    c.appendChild($("p", "cxbk-m", "من الساعة")); c.appendChild(f);
    c.appendChild($("p", "cxbk-m", "إلى الساعة")); c.appendChild(t);
    var sl = $("select", "cxbk-in"); [15, 20, 30, 45, 60].forEach(function (n) { var o = $("option", "", n + " دقيقة"); o.value = n; if (n === s.slot) o.selected = true; sl.appendChild(o); });
    c.appendChild($("p", "cxbk-m", "مدة الميعاد")); c.appendChild(sl);
    var hz = $("input", "cxbk-in"); hz.type = "number"; hz.min = 1; hz.max = 60; hz.value = s.horizon;
    c.appendChild($("p", "cxbk-m", "الحجز لحد كام يوم قدّام")); c.appendChild(hz);
    c.appendChild($("p", "cxbk-m", "الموافقة: كل حجز لازم تقبله إنت. الإعداد ده ثابت ومينفعش يتقفل."));
    var row = $("div", "cxbk-row");
    row.appendChild(btn("حفظ", "p", function () {
      if (mins(t.value) - mins(f.value) < +sl.value) { pasteMsg = "الساعات مش مظبوطة."; render(); return; }
      saveSettings({ from: f.value, to: t.value, slot: +sl.value, horizon: Math.max(1, Math.min(60, parseInt(hz.value, 10) || 14)) }); pasteMsg = "اتحفظ ✓"; render();
    }));
    c.appendChild(row);
    bodyEl.appendChild(c);

    var l = $("div", "cxbk-card");
    l.appendChild($("h3", "", "رابط صفحة الحجز"));
    l.appendChild($("p", "cxbk-m", "ابعته للعيانين أو حطه في صفحة العيادة. الصفحة بتحسب المواعيد من الإعدادات دي بس ومابتعرضش أي بيانات عيانين. لو غيّرت الإعدادات انسخ الرابط تاني."));
    l.appendChild($("div", "cxbk-pre", bookingLink()));
    var lr = $("div", "cxbk-row");
    lr.appendChild(btn("📋 نسخ الرابط", "p", function () { copy(bookingLink(), "الرابط"); }));
    lr.appendChild(btn("📲 ابعته واتساب", "", function () { window.open("https://wa.me/?text=" + encodeURIComponent("احجز ميعادك في " + clinicName() + " من هنا:\n" + bookingLink()), "_blank"); }));
    lr.appendChild(btn("فتح الصفحة", "", function () { window.open(bookingLink(), "_blank"); }));
    l.appendChild(lr);
    if (pasteMsg) l.appendChild($("p", "cxbk-m", pasteMsg));
    bodyEl.appendChild(l);

    var n = $("div", "cxbk-card");
    n.appendChild($("h3", "", "قواعد Firestore (اختياري)"));
    n.appendChild($("p", "cxbk-m", "الحجز شغال من غيرهم عن طريق واتساب. لو حبيت الطلبات توصل التطبيق لوحدها، ضيف السطرين دول جوه match /bookreq في Rules من Firebase Console:"));
    n.appendChild($("div", "cxbk-pre", RULES));
    var nr = $("div", "cxbk-row");
    nr.appendChild(btn("📋 نسخ القواعد", "", function () { copy(RULES, "القواعد"); }));
    n.appendChild(nr);
    n.appendChild($("p", "cxbk-m", fsState === "ok" ? "الحالة: شغّالة ✓" : (fsState === "denied" ? "الحالة: القواعد لسه مش مضافة (عادي، واتساب شغال)." : "الحالة: لسه ماتجرّبتش.")));
    bodyEl.appendChild(n);
  }

  /* ---------------------------- النافذة ---------------------------- */
  function render() {
    if (!sheet) return;
    bodyEl.innerHTML = "";
    var pc = pendingCount(), tc = tomorrowList().length;
    tabsEl.innerHTML = "";
    [["requests", "📥 طلبات" + (pc ? " (" + pc + ")" : "")], ["reminders", "🔔 تذكيرات بكرة" + (tc ? " (" + tc + ")" : "")], ["settings", "⚙️ الإعدادات"]].forEach(function (x) {
      var b = $("button", "cxbk-tab" + (view === x[0] ? " on" : ""), x[1]); b.type = "button";
      b.onclick = function () { view = x[0]; pasteMsg = ""; editId = null; rejectId = null; render(); };
      tabsEl.appendChild(b);
    });
    if (view === "requests") renderRequests(); else if (view === "reminders") renderReminders(); else renderSettings();
    try { window.dispatchEvent(new Event("cxbk-change")); } catch (e) {}
  }
  function open(v) {
    injectCSS(); close();
    view = v || "requests"; pasteMsg = ""; editId = null; rejectId = null;
    sheet = $("div", "cxbk-sheet");
    var head = $("div", "cxbk-head"); head.appendChild($("h2", "", "الحجز والتذكيرات"));
    var x = $("button", "cxbk-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "إغلاق"); x.onclick = close; head.appendChild(x);
    tabsEl = $("div", "cxbk-tabs"); bodyEl = $("div", "cxbk-body");
    sheet.appendChild(head); sheet.appendChild(tabsEl); sheet.appendChild(bodyEl);
    document.body.appendChild(sheet);
    render(); startFS();
  }
  function close() { if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet); sheet = bodyEl = tabsEl = null; }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sheet) close(); });

  window.CxBook = { open: open, close: close, pending: pendingCount, tomorrow: function () { return tomorrowList().length; }, link: bookingLink, _t: { parsePasted: parsePasted, settings: settings, slotTimes: slotTimes, accept: accept, ingest: ingest } };
})();
