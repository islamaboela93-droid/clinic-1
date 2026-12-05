/* ==========================================================================
   cx-ai.js — الذكاء الاصطناعي جوه برنامج العيادة (نسخة c12)
   (1) مساعد يجاوب على أسئلة عن بيانات العيادة  (2) كتابة رسائل المرضى
   (3) تحليل: أحسن الأيام، أكتر العلاجات ربحًا، المرضى المنقطعين
   (4) أفعال: حجز موعد / تسجيل دفعة / فتح ملف — بكارت تأكيد قبل أي كتابة
   (5) صوت: تسجيل من الموبايل وتحويله نص
   كل الحسابات بتتم هنا على الموبايل. الإنترنت (Groq + Gemini) بيستخدم بس في
   الصياغة الحرة والأسئلة المفتوحة، وبيبعت اللي السؤال محتاجه بس.
   ========================================================================== */
(function () {
  "use strict";
  if (window.CXAI_LOADED) return;
  window.CXAI_LOADED = 1;

  var CFG = window.CX_AI || {};
  var DAY = 86400000;

  /* ---------------------------- أدوات عامة ---------------------------- */
  function $(t, c, txt) { var e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function shift(days) { var d = new Date(); d.setDate(d.getDate() + days); return ymd(d); }
  function parseD(s) { if (!s) return null; var p = String(s).slice(0, 10).split("-"); if (p.length !== 3) return null; var d = new Date(+p[0], +p[1] - 1, +p[2]); return isNaN(d.getTime()) ? null : d; }
  function daysBetween(a, b) { var x = parseD(a), y = parseD(b); if (!x || !y) return 9999; return Math.round((y - x) / DAY); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function money(n) { return Math.round(num(n)).toLocaleString("en-US") + " ج"; }
  function sum(arr, f) { var t = 0; for (var i = 0; i < arr.length; i++) t += num(f ? f(arr[i]) : arr[i]); return t; }
  function arabicDate(s) {
    var d = parseD(s); if (!d) return "";
    var mn = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
    return d.getDate() + " " + mn[d.getMonth()];
  }
  var WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  function weekdayOf(s) { var d = parseD(s); return d ? WD[d.getDay()] : ""; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function normTreat(t) {
    var s = String(t || "").trim();
    s = s.replace(/[0-9٠-٩]+/g, " ");
    s = s.replace(/\b(ضرس|سنة|سن|فك|علوي|سفلي|أمامي|خلفي|يمين|شمال|فوق|تحت)\b/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    return s || String(t || "").trim() || "غير محدد";
  }

  /* ---------------------------- البيانات ---------------------------- */
  function getData() {
    try { if (window.__cxApi && typeof window.__cxApi.get === "function") { var d = window.__cxApi.get(); if (d && d.patients) return d; } } catch (e) {}
    try {
      var raw = localStorage.getItem("clinic:clinic-data");
      if (raw) { var o = JSON.parse(raw); if (o && o.patients) return o; }
    } catch (e) {}
    return null;
  }
  function emptyData() { return { patients: [], cases: [], payments: [], expenses: [], appointments: [], plans: [], labJobs: [], stock: [], trash: [] }; }
  function D() { return getData() || emptyData(); }

  /* رصيد كل مريض بنفس طريقة البرنامج: مجموع أسعار العلاجات - مجموع المدفوع */
  function balances(data) {
    var m = {};
    (data.patients || []).forEach(function (p) { m[p.id] = { billed: 0, paid: 0, balance: 0 }; });
    (data.cases || []).forEach(function (c) { var q = m[c.patientId]; if (q) q.billed += num(c.price); });
    (data.payments || []).forEach(function (c) { var q = m[c.patientId]; if (q) q.paid += num(c.amount); });
    for (var k in m) m[k].balance = m[k].billed - m[k].paid;
    return m;
  }
  function patById(data, id) { for (var i = 0; i < (data.patients || []).length; i++) if (data.patients[i].id === id) return data.patients[i]; return null; }

  /* آخر نشاط للمريض: آخر علاج أو دفعة أو موعد فات */
  function lastVisit(data, pid) {
    var last = "";
    (data.cases || []).forEach(function (c) { if (c.patientId === pid && c.date && c.date > last) last = c.date; });
    (data.payments || []).forEach(function (c) { if (c.patientId === pid && c.date && c.date > last) last = c.date; });
    (data.appointments || []).forEach(function (a) { if (a.patientId === pid && a.done && a.date && a.date > last) last = a.date; });
    return last;
  }
  function hasUpcoming(data, pid) {
    var t = today();
    return (data.appointments || []).some(function (a) { return a.patientId === pid && !a.done && a.date && a.date >= t; });
  }

  /* ---------------------------- الحسابات ---------------------------- */
  function todayStats(data) {
    var t = today();
    var appts = (data.appointments || []).filter(function (a) { return a.date === t && !a.done; });
    var seenIds = {};
    var casesToday = (data.cases || []).filter(function (c) { return c.date === t; });
    casesToday.forEach(function (c) { seenIds[c.patientId] = 1; });
    appts.forEach(function (a) { seenIds[a.patientId] = 1; });
    var paid = sum((data.payments || []).filter(function (p) { return p.date === t; }), function (p) { return p.amount; });
    return {
      date: t,
      appointments: appts.length,
      treated: casesToday.length,
      people: Object.keys(seenIds).length,
      collected: paid,
      appts: appts
    };
  }
  function debts(data) {
    var b = balances(data), out = [];
    (data.patients || []).forEach(function (p) {
      var x = b[p.id];
      if (x && x.balance > 0) out.push({ patient: p, balance: x.balance, billed: x.billed, paid: x.paid, last: lastVisit(data, p.id) });
    });
    out.sort(function (a, b2) { return b2.balance - a.balance; });
    return { list: out, total: sum(out, function (x) { return x.balance; }) };
  }
  function lapsed(data, days) {
    days = days || 180;
    var t = today(), out = [];
    (data.patients || []).forEach(function (p) {
      var last = lastVisit(data, p.id);
      if (!last) { out.push({ patient: p, last: "", days: 9999, never: true }); return; }
      var gap = daysBetween(last, t);
      if (gap >= days && !hasUpcoming(data, p.id)) out.push({ patient: p, last: last, days: gap });
    });
    out.sort(function (a, b) { return b.days - a.days; });
    return out;
  }
  function treatments(data, fromDate) {
    var agg = {};
    (data.cases || []).forEach(function (c) {
      if (fromDate && (!c.date || c.date < fromDate)) return;
      var k = normTreat(c.treatment);
      if (!agg[k]) agg[k] = { name: k, count: 0, revenue: 0, cost: 0, last: "" };
      agg[k].count++;
      agg[k].revenue += num(c.price);
      agg[k].cost += num(c.labFee) + num(c.materialsCost);
      if (c.date && c.date > agg[k].last) agg[k].last = c.date;
    });
    var arr = [];
    for (var k2 in agg) { agg[k2].profit = agg[k2].revenue - agg[k2].cost; arr.push(agg[k2]); }
    arr.sort(function (a, b) { return b.revenue - a.revenue; });
    return arr;
  }
  function byWeekday(data) {
    var m = {};
    for (var i = 0; i < 7; i++) m[WD[i]] = { day: WD[i], revenue: 0, visits: 0, profit: 0 };
    (data.cases || []).forEach(function (c) {
      var w = weekdayOf(c.date); if (!w || !m[w]) return;
      m[w].revenue += num(c.price); m[w].visits++;
      m[w].profit += num(c.price) - num(c.labFee) - num(c.materialsCost);
    });
    var arr = WD.map(function (d) { return m[d]; });
    arr.sort(function (a, b) { return b.revenue - a.revenue; });
    return arr;
  }
  function monthsBack(n) {
    var out = [], d = new Date();
    for (var i = n - 1; i >= 0; i--) {
      var x = new Date(d.getFullYear(), d.getMonth() - i, 1);
      out.push({ key: x.getFullYear() + "-" + pad(x.getMonth() + 1), label: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"][x.getMonth()], collected: 0, billed: 0, costs: 0 });
    }
    return out;
  }
  function monthly(data, n) {
    var arr = monthsBack(n || 6), idx = {};
    arr.forEach(function (m, i) { idx[m.key] = i; });
    (data.payments || []).forEach(function (p) { var k = String(p.date || "").slice(0, 7); if (k in idx) arr[idx[k]].collected += num(p.amount); });
    (data.cases || []).forEach(function (c) {
      var k = String(c.date || "").slice(0, 7); if (!(k in idx)) return;
      arr[idx[k]].billed += num(c.price);
      arr[idx[k]].costs += num(c.labFee) + num(c.materialsCost);
    });
    (data.expenses || []).forEach(function (e) {
      var k = String(e.date || "").slice(0, 7); if (!(k in idx)) return;
      if (e.category !== "معمل" && e.category !== "خامات") arr[idx[k]].costs += num(e.amount);
    });
    return arr;
  }
  function tomorrowAppts(data) {
    var t = shift(1);
    return (data.appointments || []).filter(function (a) { return a.date === t && !a.done; });
  }

  /* ---------------------------- المزوّدين: Groq + Gemini ---------------------------- */
  var K_GKEY = "clinic:ai-key", K_QKEY = "clinic:ai-qkey", K_MODEL = "clinic:ai-model", K_USE = "clinic:ai-usage";
  var G_MODEL = localStorage.getItem(K_MODEL) || CFG.model || "gemini-flash-lite-latest";
  var Q_MODEL = CFG.groqModel || "qwen/qwen3.8-27b";
  var Q_STT = CFG.whisperModel || "whisper-large-v3-turbo";
  var G_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
  var Q_URL = "https://api.groq.com/openai/v1/chat/completions";
  var Q_AUDIO = "https://api.groq.com/openai/v1/audio/transcriptions";
  var G_DAY = 20, Q_DAY = 1000;

  function gKey() { try { return (localStorage.getItem(K_GKEY) || CFG.key || "").trim(); } catch (e) { return String(CFG.key || "").trim(); } }
  function qKey() { try { return (localStorage.getItem(K_QKEY) || CFG.groqKey || "").trim(); } catch (e) { return String(CFG.groqKey || "").trim(); } }
  function setGKey(k) { try { if (k && k.trim()) localStorage.setItem(K_GKEY, k.trim()); else localStorage.removeItem(K_GKEY); } catch (e) {} }
  function setQKey(k) { try { if (k && k.trim()) localStorage.setItem(K_QKEY, k.trim()); else localStorage.removeItem(K_QKEY); } catch (e) {} }
  function anyKey() { return !!(qKey() || gKey()); }

  /* شاشة تسجيل المفتاح على الجهاز: بتظهر لو مفيش مفتاح متحفظ على الجهاز ده */
  function keySetupCard() {
    var c = $("div", "cxai-card");
    c.appendChild($("h3", null, "المفتاح مش متسجل على الجهاز ده"));
    c.appendChild($("p", "cxai-muted", "الصق المفتاح مرة واحدة هنا وخلاص. بيتحفظ على الجهاز ده بس، مش بيتزامن ومش بيتبعت لأي حد، ومش موجود في الكود اللي على النت."));
    var i1 = $("input", "cxai-input");
    i1.type = "password"; i1.placeholder = "مفتاح Groq (بيبدأ بـ gsk_)"; i1.value = qKey(); i1.style.marginTop = "10px";
    c.appendChild(i1);
    var i2 = $("input", "cxai-input");
    i2.type = "password"; i2.placeholder = "مفتاح Google (اختياري — احتياطي)"; i2.value = gKey(); i2.style.marginTop = "8px";
    c.appendChild(i2);
    var row = $("div", "cxai-row"); row.style.marginTop = "10px";
    var save = $("button", "cxai-btn primary", "حفظ على الجهاز");
    save.onclick = function () {
      setQKey(i1.value); setGKey(i2.value);
      UI.setNote = anyKey() ? "اتحفظ ✓ جرّب تسأل دلوقتي." : "لسه مفيش مفتاح — الصق مفتاح واحد على الأقل.";
      render();
    };
    row.appendChild(save);
    var clr = $("button", "cxai-btn soft", "مسح من الجهاز");
    clr.onclick = function () { setQKey(""); setGKey(""); UI.setNote = "اتمسح من الجهاز."; render(); };
    row.appendChild(clr);
    c.appendChild(row);
    return c;
  }

  /* fetch بمهلة: عشان ميفضلش "بفكر…" معلق لو الخدمة اتأخرت */
  function fetchT(url, opts, ms) {
    if (typeof AbortController === "undefined") return fetch(url, opts);
    var ctl = new AbortController(), o = {}, k;
    for (k in opts) o[k] = opts[k];
    o.signal = ctl.signal;
    var t = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, ms || 30000);
    return fetch(url, o).then(function (r) { clearTimeout(t); return r; }, function () { clearTimeout(t); throw { code: "timeout" }; });
  }

  function usage() {
    var o = { date: today(), gemini: 0, groq: 0, deadG: false, deadQ: false };
    try {
      var raw = localStorage.getItem(K_USE);
      if (raw) { var x = JSON.parse(raw); if (x && x.date === o.date) { o.gemini = (x.gemini != null ? x.gemini : (x.n || 0)); o.groq = x.groq || 0; o.deadG = !!x.deadG; o.deadQ = !!x.deadQ; } }
    } catch (e) {}
    return o;
  }
  function saveUsage(o) { try { localStorage.setItem(K_USE, JSON.stringify(o)); } catch (e) {} }
  function bump(p) { var u = usage(); if (p === "groq") u.groq++; else u.gemini++; saveUsage(u); return u; }
  function markDead(p) { var u = usage(); if (p === "groq") u.deadQ = true; else u.deadG = true; saveUsage(u); }

  /* ذاكرة المحادثة: آخر كام دور بيتبعتوا مع السؤال عشان المتابعة تفضل على نفس الموضوع */
  function histToGemini(hist) {
    var out = [];
    (hist || []).forEach(function (h) {
      var r = h.role === "assistant" ? "model" : "user";
      if (out.length && out[out.length - 1].role === r) out[out.length - 1].parts[0].text += "\n" + h.content;
      else out.push({ role: r, parts: [{ text: h.content }] });
    });
    while (out.length && out[0].role !== "user") out.shift();
    return out;
  }
  function askGemini(prompt, sys, opts) {
    var key = gKey();
    if (!key) return Promise.reject({ code: "nokey", prov: "gemini" });
    var body = {
      contents: histToGemini(opts && opts.history).concat([{ role: "user", parts: [{ text: prompt }] }]),
      generationConfig: { temperature: (opts && opts.temperature) || 0.7, maxOutputTokens: (opts && opts.maxTokens) || 900 }
    };
    if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    var url = G_URL + encodeURIComponent(G_MODEL) + ":generateContent?key=" + encodeURIComponent(key);
    function once() {
      return fetchT(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 25000).then(function (r) {
        if (r.status === 429) { markDead("gemini"); throw { code: "quota", prov: "gemini" }; }
        if (r.status === 400 || r.status === 403) throw { code: "badkey", prov: "gemini", status: r.status };
        if (!r.ok) throw { code: "http", prov: "gemini", status: r.status };
        return r.json();
      });
    }
    return once().catch(function (e) {
      if (e && e.code === "http" && e.status >= 500) {
        return new Promise(function (res) { setTimeout(res, 900); }).then(once);
      }
      throw e;
    }).then(function (j) {
      var c = (j.candidates && j.candidates[0]) || {}, parts = (c.content && c.content.parts) || [];
      var txt = parts.map(function (p) { return p.text || ""; }).join("").trim();
      if (!txt) throw { code: "empty", prov: "gemini", finish: c.finishReason };
      bump("gemini"); return txt;
    });
  }

  function askGroq(prompt, sys, opts) {
    var key = qKey();
    if (!key) return Promise.reject({ code: "nokey", prov: "groq" });
    var msgs = [];
    if (sys) msgs.push({ role: "system", content: sys });
    ((opts && opts.history) || []).forEach(function (h) { msgs.push({ role: h.role, content: h.content }); });
    msgs.push({ role: "user", content: prompt });
    var body = { model: Q_MODEL, messages: msgs, temperature: (opts && opts.temperature) || 0.7, max_tokens: (opts && opts.maxTokens) || 900 };
    if (opts && opts.json) body.response_format = { type: "json_object" };
    return fetchT(Q_URL, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body)
    }, 40000).then(function (r) {
      if (r.status === 429) { markDead("groq"); throw { code: "quota", prov: "groq" }; }
      if (r.status === 401 || r.status === 403) throw { code: "badkey", prov: "groq", status: r.status };
      if (!r.ok) throw { code: "http", prov: "groq", status: r.status };
      return r.json();
    }).then(function (j) {
      var m = (j.choices && j.choices[0] && j.choices[0].message) || {};
      var txt = String(m.content || "").trim();
      if (!txt) throw { code: "empty", prov: "groq" };
      bump("groq"); return txt;
    });
  }

  /* كل طلبات النص من هنا: Groq الأول (حصة أكبر)، وجيميناي احتياطي */
  function askAI(prompt, sys, opts) {
    if (!navigator.onLine) return Promise.reject({ code: "offline" });
    var u = usage(), order = [];
    if (qKey() && !u.deadQ) order.push("groq");
    if (gKey() && !u.deadG) order.push("gemini");
    if (!order.length) return Promise.reject({ code: (!qKey() && !gKey()) ? "nokey" : "quota" });
    var errs = [];
    function step(i) {
      if (i >= order.length) {
        var e = errs[errs.length - 1] || { code: "http" };
        if (errs.some(function (x) { return x && x.code === "quota"; })) e = { code: "quota", all: true };
        return Promise.reject(e);
      }
      var p = order[i], fn = (p === "groq") ? askGroq : askGemini;
      return fn(prompt, sys, opts).catch(function (e) { errs.push(e || {}); return step(i + 1); });
    }
    return step(0);
  }

  /* نسخ صوتي: Groq Whisper */
  function transcribe(blob) {
    var key = qKey();
    if (!key) return Promise.reject({ code: "nostt" });
    if (!navigator.onLine) return Promise.reject({ code: "offline" });
    var ext = "webm";
    try {
      if (/ogg/.test(blob.type)) ext = "ogg";
      else if (/mp4|m4a|aac/.test(blob.type)) ext = "m4a";
      else if (/wav/.test(blob.type)) ext = "wav";
    } catch (e) {}
    var fd = new FormData();
    fd.append("file", blob, "voice." + ext);
    fd.append("model", Q_STT);
    fd.append("language", "ar");
    fd.append("response_format", "json");
    fd.append("temperature", "0");
    return fetchT(Q_AUDIO, { method: "POST", headers: { Authorization: "Bearer " + key }, body: fd }, 45000).then(function (r) {
      if (r.status === 429) { markDead("groq"); throw { code: "quota", prov: "groq" }; }
      if (r.status === 401 || r.status === 403) throw { code: "badkey", prov: "groq", status: r.status };
      if (!r.ok) throw { code: "http", prov: "groq", status: r.status };
      return r.json();
    }).then(function (j) {
      var t = String((j && j.text) || "").trim();
      if (!t) throw { code: "emptyvoice" };
      /* ويسبر بيخترع جمل جاهزة لما مفيش كلام واضح */
      if (/اشترك(وا)? في القناة|ترجمة نانسي|شكرا للمشاهدة|thank you for watching|subscribe to|الموسيقى الهادئة/i.test(t)) throw { code: "emptyvoice" };
      return t;
    });
  }

  /* ---------------------------- قراءة صورة (خط إيد / ورق مكتوب) ---------------------------- */
  var OCR_SYS = "انت بتقرا صورة من عيادة أسنان: ورق مكتوب بخط اليد أو مطبوع، فيه أسماء و أرقام و تواريخ و مبالغ، ويمكن جداول. "
    + "اكتب اللي في الصورة زي ما هو بالحرف، بالعربي، من غير أي شرح ولا تعليق ومن غير ما تصلّح الإملاء. "
    + "مهم جدًا: أي كلمة أو اسم أو رقم أو تاريخ أو مبلغ مش متأكد منه ١٠٠٪، حطه بين قوسين بالشكل ده (؟النص) — ممنوع تخمّن وتكتب من غير العلامة دي. "
    + "لو حاجة مش مقروءة خالص اكتب (؟غير واضح). "
    + "لو فيه جدول: رجّعه صفوف وأعمدة، كل صف في سطر لوحده، وبين كل عمود علامة | . حط سطر العناوين الأول. "
    + "اكتب الأرقام والتواريخ والمبالغ بالأرقام زي ما هي في الصورة. متضيفش أي كلام مش موجود في الصورة.";

  function splitDataUrl(u) {
    var m = /^data:([^;]+);base64,(.*)$/.exec(String(u || ""));
    return m ? { mime: m[1], data: m[2] } : null;
  }
  function geminiVision(dataUrl, prompt, sys) {
    var key = gKey();
    if (!key) return Promise.reject({ code: "nokey", prov: "gemini" });
    var d = splitDataUrl(dataUrl);
    if (!d) return Promise.reject({ code: "badimg" });
    var body = {
      contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: d.mime, data: d.data } }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 2000 }
    };
    if (sys) body.systemInstruction = { parts: [{ text: sys }] };
    var url = G_URL + encodeURIComponent(G_MODEL) + ":generateContent?key=" + encodeURIComponent(key);
    function once() {
      return fetchT(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 45000).then(function (r) {
        if (r.status === 429) { markDead("gemini"); throw { code: "quota", prov: "gemini" }; }
        if (r.status === 400 || r.status === 403) throw { code: "badkey", prov: "gemini", status: r.status };
        if (!r.ok) throw { code: "http", prov: "gemini", status: r.status };
        return r.json();
      });
    }
    return once().catch(function (e) {
      if (e && e.code === "http" && e.status >= 500) return new Promise(function (res) { setTimeout(res, 900); }).then(once);
      throw e;
    }).then(function (j) {
      var c = (j.candidates && j.candidates[0]) || {}, parts = (c.content && c.content.parts) || [];
      var txt = parts.map(function (p) { return p.text || ""; }).join("").trim();
      if (!txt) throw { code: "empty", prov: "gemini" };
      bump("gemini"); return txt;
    });
  }
  function groqVision(dataUrl, prompt, sys) {
    var key = qKey();
    if (!key) return Promise.reject({ code: "nokey", prov: "groq" });
    var msgs = [];
    if (sys) msgs.push({ role: "system", content: sys });
    msgs.push({ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } }] });
    var body = { model: Q_MODEL, messages: msgs, temperature: 0.1, max_tokens: 2000 };
    return fetchT(Q_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) }, 60000).then(function (r) {
      if (r.status === 429) { markDead("groq"); throw { code: "quota", prov: "groq" }; }
      if (r.status === 401 || r.status === 403) throw { code: "badkey", prov: "groq", status: r.status };
      if (!r.ok) throw { code: "http", prov: "groq", status: r.status };
      return r.json();
    }).then(function (j) {
      var m = (j.choices && j.choices[0] && j.choices[0].message) || {};
      var txt = String(m.content || "").trim();
      if (!txt) throw { code: "empty", prov: "groq" };
      bump("groq"); return txt;
    });
  }
  /* الصور: جيميناي الأول لأنه بيقرا الخط العربي أحسن بكتير في التجربة، وGroq احتياطي */
  function askVision(prompt, dataUrl, sysOver) {
    if (!navigator.onLine) return Promise.reject({ code: "offline" });
    var u = usage(), order = [];
    if (gKey() && !u.deadG) order.push("gemini");
    if (qKey() && !u.deadQ) order.push("groq");
    if (!order.length) return Promise.reject({ code: (!qKey() && !gKey()) ? "nokey" : "quota" });
    var errs = [];
    function step(i) {
      if (i >= order.length) {
        var e = errs[errs.length - 1] || { code: "http" };
        if (errs.some(function (x) { return x && x.code === "quota"; })) e = { code: "quota", all: true };
        return Promise.reject(e);
      }
      var p = order[i], fn = (p === "gemini") ? geminiVision : groqVision;
      return fn(dataUrl, prompt, sysOver || OCR_SYS).catch(function (e) { errs.push(e || {}); return step(i + 1); });
    }
    return step(0);
  }
  /* تصغير الصورة قبل ما تتبعت (سرعة وحجم) */
  function shrinkImage(file, cb) {
    if (!/^image\//.test(String(file.type || ""))) { cb({ code: "badimg" }); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var max = 1600, w = img.width, h = img.height;
        if (w > max || h > max) { var s = Math.min(max / w, max / h); w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s)); }
        var c = document.createElement("canvas");
        c.width = w; c.height = h;
        var ctx = c.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        try { cb(null, c.toDataURL("image/jpeg", 0.86), w, h); } catch (e) { cb({ code: "badimg" }); }
      };
      img.onerror = function () { cb({ code: "badimg" }); };
      img.src = fr.result;
    };
    fr.onerror = function () { cb({ code: "badimg" }); };
    fr.readAsDataURL(file);
  }

  function aiError(e) {
    var c = (e && e.code) || "", p = (e && e.prov) || "";
    if (c === "nokey") return "مفيش مفتاح ذكاء اصطناعي متسجل على الجهاز ده. حطه من الكارت اللي فوق («المفتاح مش متسجل») أو من «إعدادات AI»، أو اسألني سؤال من اللي تحت وشغّال من غير نت.";
    if (c === "offline") return "مفيش نت دلوقتي، فالصياغة بالذكاء الاصطناعي مش متاحة. الحسابات والأرقام شغالة عادي من غير نت.";
    if (c === "quota" && e && e.all) return "خلصت حصة الذكاء الاصطناعي النهارده (Groq وجيميناي). بكرة ترجع تلقائي. الحسابات والتحليل شغالين عادي.";
    if (c === "quota") return "خلصت حصة " + (p === "groq" ? "Groq" : "جيميناي") + " المجانية النهارده. البرنامج بيحوّل للمزوّد التاني لوحده؛ لو الرسالة دي ظهرت يبقى الاتنين خلصوا. بكرة ترجع تلقائي.";
    if (c === "badkey") return "المفتاح مش مقبول (" + (p === "groq" ? "Groq" : "جيميناي") + " رفضه). راجع المفتاح في «إعدادات AI».";
    if (c === "timeout") return "الخدمة اتأخرت في الرد. جرّب تاني بعد لحظة.";
    if (c === "badimg") return "الملف ده مش صورة، أو مش قادر أقراه. جرّب صورة تانية من الكاميرا.";
    if (c === "empty") return "الموديل مرجّعش رد. جرّب تاني بعد شوية.";
    if (c === "emptyvoice") return "مسِعتش كلام في التسجيل. جرّب تسجّل تاني وانت قريب من الميك.";
    if (c === "nostt") return "التسجيل الصوتي محتاج مفتاح Groq. حطّه في «إعدادات AI».";
    if (c === "mic") return "المتصفح مش سامح بالمايك. من إعدادات المتصفح اسمح للموقع بالميكروفون وجرّب تاني.";
    if (c === "nomic") return "المتصفح ده مش بيدعم التسجيل. اكتب سؤالك عادي.";
    if (c === "http" && (e.status === 503 || e.status === 500)) return "الموديل مشغول دلوقتي. جرّب تاني بعد لحظة.";
    return "حصلت مشكلة في الاتصال بالذكاء الاصطناعي" + (e && e.status ? " (" + e.status + ")" : "") + ". جرّب تاني.";
  }

  /* ---------------------------- المساعد: فهم السؤال محليًا ---------------------------- */
  function has(q, words) { for (var i = 0; i < words.length; i++) if (q.indexOf(words[i]) >= 0) return true; return false; }
  function digits(s) { return String(s).replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); }); }

  function detect(q) {
    q = digits(String(q || "").toLowerCase());
    /* سؤال نصيحة/خطة = محتاج الموديل، مش حساب */
    if (has(q, ["إزاي", "ازاي", "أزود", "ازود", "أقلل", "خطة", "نصيحة", "نصائح", "أعمل إيه", "اعمل ايه", "أطور", "اطور", "تسويق", "أفكار", "افكار", "تحسين", "أرتب", "ارتب", "أحسن طريقة", "تنصحني", "رأيك"])) return "advice";
    if (has(q, ["مين عليه", "عليه فلوس", "عليهم فلوس", "مديون", "باقي", "متأخر", "ديون", "حساب متبقي", "مش دافع"])) return "debts";
    if (has(q, ["ماجاش", "مجاش", "منقطع", "غايب", "غائب", "بقاله", "من زمان", "شهور", "سنة ماجاش"])) return "lapsed";
    if (has(q, ["أكتر علاج", "اكتر علاج", "أشهر علاج", "اشهر علاج", "بيتعمل", "العلاجات"])) return "top_treatment";
    if (has(q, ["أحسن يوم", "احسن يوم", "أنشط", "انشط", "أيام الشغل", "ايام الشغل", "أحسن أيام"])) return "best_days";
    if (has(q, ["بكرة", "بكره", "غدا", "غدًا"])) return "appt_tomorrow";
    if (has(q, ["ربح", "مكسب", "الأرباح", "الارباح"])) return "profit";
    if (has(q, ["كام", "قد إيه", "اد إيه", "إيه"]) && has(q, ["دخل", "كسبت", "تحصيل", "محصل", "إيراد", "ايراد"])) return "income";
    if (has(q, ["كام عيان", "كام مريض", "عدد المرضى", "النهارده", "النهاردة", "اليوم"])) return "today";
    if (has(q, ["كام مريض عندي", "إجمالي المرضى", "عدد العيانين", "كل المرضى"])) return "count";
    if (has(q, ["مريض", "عيادة فلان", "بيانات"])) return "lookup";
    return "unknown";
  }

  /* ---------------------------- بيانات إضافية: مخزون / معمل / خطط / مصروفات ---------------------------- */
  function stockSummary(data) {
    var recs = (data.stock || []).filter(function (r) { return r && !r.hidden; });
    var out = [], low = [], need = [], counted = 0;
    recs.forEach(function (r) {
      var name = String(r.name || (String(r.id || "").indexOf("c:") === 0 ? String(r.id).slice(2) : "")).trim();
      if (!name) return;
      var q = (r.qty === null || r.qty === undefined || r.qty === "" || isNaN(+r.qty)) ? null : +r.qty, mn = +r.min || 0;
      if (q !== null) counted++;
      if (q !== null && q <= 0) out.push(name);
      else if (q !== null && mn > 0 && q <= mn) low.push(name + " (" + q + ")");
      else if (r.need) need.push(name);
    });
    return { out: out, low: low, need: need, counted: counted, total: recs.length };
  }
  function stockText(data) {
    var s = stockSummary(data);
    if (!s.out.length && !s.low.length && !s.need.length) {
      return s.counted ? ("مفيش صنف خلصان أو قرّب يخلص في الأصناف اللي اتعدّت (" + s.counted + " صنف). الأصناف اللي ماتعدّتش مش ظاهرة عندي.") : "مفيش جرد مسجل للمخزون لسه، فمقدرش أقول إيه الناقص.";
    }
    var p = [];
    if (s.out.length) p.push("خلصان: " + s.out.slice(0, 15).join("، "));
    if (s.low.length) p.push("قرّب يخلص: " + s.low.slice(0, 15).join("، "));
    if (s.need.length) p.push("متعلّم إنك محتاجه: " + s.need.slice(0, 15).join("، "));
    return p.join(" | ") + ". (من " + s.counted + " صنف متعدّ، والباقي ماتعدّش)";
  }
  var LAB_ST = { sent: "اتبعت للمعمل", ready: "جاهز عند المعمل", received: "وصل العيادة", fitted: "اتركّب" };
  function labList(data) {
    return (data.labJobs || []).filter(function (j) { return j && j.status !== "fitted" && patById(data, j.patientId); }).map(function (j) {
      var p = patById(data, j.patientId), work = j.work || j.workType || j.type || j.item || "";
      var late = j.status === "sent" && j.dueDate && j.dueDate < today();
      return { text: p.name + (work ? " (" + work + ")" : "") + " — " + (j.labName || "معمل مش مكتوب") + " — " + (LAB_ST[j.status] || LAB_ST.sent) + (j.dueDate ? " — ميعاد " + j.dueDate : "") + (late ? " — متأخر" : ""), late: late };
    });
  }
  function labText(data) {
    var l = labList(data);
    if (!l.length) return "مفيش شغل شغال في المعمل دلوقتي (كله اتركّب أو مفيش حاجة متسجلة).";
    var late = l.filter(function (x) { return x.late; }).length;
    return l.length + " شغل في المعمل" + (late ? " (منهم " + late + " متأخر)" : "") + ": " + l.slice(0, 10).map(function (x) { return x.text; }).join(" | ");
  }
  function plansList(data) {
    return (data.plans || []).map(function (pl) {
      var p = patById(data, pl.patientId); if (!p) return null;
      var done = (pl.sessions || []).length, planned = +pl.planned || 0;
      if (planned && done >= planned) return null;
      var paid = sum((data.payments || []).filter(function (x) { return x.planId === pl.id; }), function (x) { return x.amount; });
      return p.name + " — " + (pl.treatment || "خطة") + " — جلسات " + done + "/" + (planned || "؟") + " — متبقي من الخطة " + money(num(pl.total) - paid);
    }).filter(Boolean);
  }
  function plansText(data) {
    var l = plansList(data);
    return l.length ? (l.length + " خطة علاج شغالة: " + l.slice(0, 10).join(" | ")) : "مفيش خطط علاج شغالة دلوقتي.";
  }
  function expText(data) {
    var ym = today().slice(0, 7), ex = data.expenses || [], mo = ex.filter(function (x) { return String(x.date || "").slice(0, 7) === ym; });
    if (!ex.length) return "مفيش مصروفات متسجلة.";
    var cat = {};
    mo.forEach(function (x) { var c = x.category || "غير مصنّف"; cat[c] = (cat[c] || 0) + num(x.amount); });
    var top = Object.keys(cat).sort(function (a, b) { return cat[b] - cat[a]; }).slice(0, 6).map(function (c) { return c + " " + money(cat[c]); });
    var last = ex.slice().sort(function (a, b) { return String(b.date || "") < String(a.date || "") ? -1 : 1; }).slice(0, 4).map(function (x) { return String(x.date || "").slice(0, 10) + " " + (x.category || "") + (x.desc ? " (" + x.desc + ")" : "") + " " + money(x.amount); });
    return "مصروفات الشهر ده: " + money(sum(mo, function (x) { return x.amount; })) + " (" + mo.length + " بند)" + (top.length ? " — أكتر: " + top.join("، ") : "") + ". آخر المصروفات: " + last.join(" | ");
  }
  function extraLocal(q) {
    var data = D(), qn = normAr(q);
    if (/(مخزون|خامات|مستلزمات|جرد)/.test(qn) || (/ناقص/.test(qn) && !/(عيان|مريض)/.test(qn))) return stockText(data);
    if (/(معمل|لاب|تركيبات)/.test(qn) && !/(مصروف|حساب)/.test(qn)) return labText(data);
    if (/(مصروف|مصاريف|صرفت)/.test(qn)) return expText(data);
    if (/(خطه علاج|خطط|جلسات)/.test(qn)) return plansText(data);
    if (/(تقويم اسنان|تقويم|ortho)/.test(qn)) return "مفيش بيانات تقويم متسجلة في البرنامج غير خامات التقويم في المخزون، فمقدرش أجاوب عن حالات تقويم.";
    return "";
  }

  function answerLocal(q) {
    var xl = extraLocal(q);
    if (xl) return xl;
    var data = D(), k = detect(q), b, l;
    if (k === "today") {
      var t = todayStats(data);
      if (!t.people && !t.collected) return "النهارده (" + arabicDate(t.date) + ") لسه مفيش مواعيد ولا علاجات مسجّلة ولا دفعات. لو عايز، قولّي وأنا أضيفهم من التطبيق.";
      var s = "النهارده " + arabicDate(t.date) + ": ";
      s += t.appointments + " موعد، و" + t.treated + " علاج اتسجل، و" + t.people + " عيان في العيادة. ";
      if (t.collected) s += "المحصّل النهارده " + money(t.collected) + ".";
      else s += "لسه مفيش دفعات النهارده.";
      return s;
    }
    if (k === "income") {
      var t2 = todayStats(data);
      return "المحصّل النهارده " + money(t2.collected) + " من " + (data.payments || []).filter(function (p) { return p.date === t2.date; }).length + " دفعة.";
    }
    if (k === "debts") {
      b = debts(data);
      if (!b.list.length) return "تمام، مفيش حد عليه فلوس دلوقتي.";
      var top = b.list.slice(0, 5).map(function (x) { return x.patient.name + " (" + money(x.balance) + ")"; }).join("، ");
      return "فيه " + b.list.length + " عيان عليهم فلوس، وإجمالي المتأخر " + money(b.total) + ". أكبرهم: " + top + ".";
    }
    if (k === "lapsed") {
      l = lapsed(data, 180);
      if (!l.length) return "مفيش حد منقطع أكتر من ٦ شهور دلوقتي.";
      var names = l.slice(0, 5).map(function (x) { return x.patient.name + (x.never ? " (مفيش زيارات مسجّلة)" : " (آخر زيارة " + arabicDate(x.last) + ")"); }).join("، ");
      return l.length + " عيان ماجوش من ٦ شهور وأكتر. أولهم: " + names + ".";
    }
    if (k === "top_treatment") {
      var tr = treatments(data, shift(-365)).slice(0, 3);
      if (!tr.length) return "مفيش علاجات مسجّلة في آخر سنة.";
      return "أكتر علاجات في آخر سنة: " + tr.map(function (x) { return x.name + " (" + x.count + " مرة، " + money(x.revenue) + ")"; }).join("، ") + ".";
    }
    if (k === "best_days") {
      var wd = byWeekday(data).filter(function (x) { return x.visits > 0; });
      if (!wd.length) return "مفيش بيانات كفاية أحسب منها أحسن الأيام.";
      return "أحسن أيام الشغل: " + wd.slice(0, 3).map(function (x) { return x.day + " (" + x.visits + " علاج، " + money(x.revenue) + ")"; }).join("، ") + ".";
    }
    if (k === "profit") {
      var mo = monthly(data, 1)[0];
      return "شهر " + mo.label + ": محصّل " + money(mo.collected) + "، فواتير " + money(mo.billed) + "، تكاليف " + money(mo.costs) + ".";
    }
    if (k === "appt_tomorrow") {
      var ap = tomorrowAppts(data);
      if (!ap.length) return "مفيش مواعيد مسجّلة بكرة (" + arabicDate(shift(1)) + ").";
      var list = ap.slice(0, 6).map(function (a) { var p = patById(data, a.patientId); return (p ? p.name : "مريض") + (a.time ? " الساعة " + a.time : ""); }).join("، ");
      return "بكرة " + ap.length + " موعد: " + list + ".";
    }
    if (k === "count") {
      return "عندك " + (data.patients || []).length + " مريض مسجّل، فيهم " + (data.patients || []).filter(function (p) { return !lastVisit(data, p.id); }).length + " لسه مفيش لهم زيارات.";
    }
    if (k === "lookup") {
      var name = String(q).replace(/[؟?]/g, "").replace(/^(مريض|عيادة|بيانات|عن|فين|كام)\s+/g, "").trim();
      var probe = name.length >= 2 ? name : String(q);
      var found = findPatientsIn(probe);
      b = balances(data);
      if (!found.length) {
        var near = closeNames(probe, 5);
        return "دورت على «" + probe + "» ومفيش عيان مطابق بالاسم ده."
          + (near.length ? " أقرب الأسماء المسجلة: " + near.map(function (x) { return x.name + (x.phone ? " (" + x.phone + ")" : ""); }).join("، ") + ". تقصد مين؟"
                         : " اكتب جزء من الاسم أو رقم التليفون وأنا أدور.");
      }
      if (found.length > 1 && normName(found[0].name) !== normName(found[1].name)) {
        return "فيه " + found.length + " عيان مطابقين لـ«" + probe + "»: " + found.slice(0, 5).map(function (x) { return patLabel(data, x); }).join(" | ") + ". تقصد مين؟";
      }
      var p0 = found[0], x0 = b[p0.id] || { billed: 0, paid: 0, balance: 0 }, lv = lastVisit(data, p0.id);
      return p0.name + ": علاج " + money(x0.billed) + "، دفع " + money(x0.paid) + "، الباقي " + money(x0.balance) + (lv ? "، آخر زيارة " + arabicDate(lv) : "، مفيش زيارات مسجّلة") + ".";
    }
    return null;
  }

  /* ملخص أرقام فقط (من غير أسماء ولا أرقام تليفونات) بيتبعت للموديل */
  function digest() {
    var data = D(), t = todayStats(data), b = debts(data), l = lapsed(data, 180), tr = treatments(data, shift(-365)).slice(0, 8), wd = byWeekday(data).filter(function (x) { return x.visits > 0; }), mo = monthly(data, 6);
    var lines = [];
    lines.push("تاريخ النهارده: " + t.date);
    lines.push("مرضى مسجلين: " + (data.patients || []).length + " | علاجات: " + (data.cases || []).length + " | مواعيد: " + (data.appointments || []).length);
    lines.push("النهارده: مواعيد " + t.appointments + "، علاجات " + t.treated + "، محصل " + Math.round(t.collected) + " ج");
    lines.push("متأخرات: " + b.list.length + " مريض بإجمالي " + Math.round(b.total) + " ج");
    lines.push("منقطعين أكتر من 6 شهور: " + l.length);
    lines.push("أكتر علاجات (سنة): " + tr.map(function (x) { return x.name + " x" + x.count + " = " + Math.round(x.revenue) + "ج"; }).join(" | "));
    lines.push("أيام الشغل: " + wd.map(function (x) { return x.day + ":" + x.visits; }).join(" | "));
    lines.push("المخزون: " + stockText(data));
    lines.push("المعمل: " + labText(data));
    lines.push("خطط العلاج: " + plansText(data));
    lines.push("المصروفات: " + expText(data));
    lines.push("التقويم: مفيش بيانات تقويم متسجلة (غير خامات المخزون)");
    lines.push("آخر 6 شهور (محصل/فواتير/تكاليف): " + mo.map(function (m) { return m.label + " " + Math.round(m.collected) + "/" + Math.round(m.billed) + "/" + Math.round(m.costs); }).join(" | "));
    return lines.join("\n");
  }

  /* ---------------------------- كتابة رسائل المرضى ---------------------------- */
  var MSG_TYPES = [
    { id: "reminder", label: "تذكير موعد" },
    { id: "followup", label: "متابعة بعد خلع" },
    { id: "offer", label: "عرض الشهر" },
    { id: "recall", label: "وحشتنا (منقطع)" },
    { id: "debt", label: "تذكير حساب" }
  ];
  function clinicName(data) { return (data && data.clinicName) || "عيادة د. اسلام ابو العلا"; }
  function tmpl(type, name, extra, data) {
    var c = clinicName(data);
    extra = extra || {};
    if (type === "reminder") {
      var when = extra.date ? arabicDate(extra.date) : "بكرة";
      return "أهلاً " + name + " 👋\nتذكير بموعدك " + when + (extra.time ? " الساعة " + extra.time : "") + " في " + c + ".\nلو محتاج تغيّره كلمني على 0502072338.\n" + c;
    }
    if (type === "followup") {
      return "أهلاً " + name + " 👋\nعاملة/عامل إيه بعد الخلع؟ لو فيه وجع أو تورم أو نزيف مستمر كلمني فورًا.\nمهم: متغسلش بقوة أول ٢٤ ساعة، وابعد عن الشفاطة والتدخين.\n" + c + " - 0502072338";
    }
    if (type === "offer") {
      return "أهلاً " + name + " 👋\nعرض الشهر في " + c + ": تنضيف الأسنان مجانًا مع الكشف.\nالعيادة شغالة السبت والاتنين والأربع والخميس من ٥ لـ ١٠ مساءً.\nللحجز: 0502072338";
    }
    if (type === "recall") {
      return "أهلاً " + name + " 👋\nوحشتنا! بقالك فترة مجتليش العيادة، ومتابعة الأسنان كل ٦ شهور بتوفّر عليك كتير.\nتحب أحجزلك كشف؟ العيادة من ٥ لـ ١٠ مساءً.\n" + c + " - 0502072338";
    }
    if (type === "debt") {
      return "أهلاً " + name + " 👋\nتذكير ودّي: فاضل " + (extra.amount ? money(extra.amount) : "مبلغ") + " من حساب العلاج.\nينفع تدفعه في زيارتك الجاية أو تحويل.\nشكرًا لثقتك - " + c;
    }
    return "";
  }
  function polishWithAI(text, name, type) {
    var safe = text.split(name).join("[الاسم]");
    var sys = "أنت بتساعد دكتور أسنان مصري في كتابة رسائل واتساب للمرضى. اكتب بالعامية المصرية، قصير، ودود، من غير إيموجي كتير، ومن غير أي مبالغة. حافظ على كل المعلومات والأرقام والتواريخ زي ما هي. رجّع الرسالة بس من غير أي شرح.";
    return askAI("أعد صياغة رسالة الواتساب دي بشكل أفضل وأدفأ، ونفس المعنى بالظبط:\n\n" + safe, sys).then(function (out) {
      var t = out.replace(/^["'\s]+|["'\s]+$/g, "");
      return name ? t.split("[الاسم]").join(name) : t;
    });
  }

  /* ---------------------------- الشكل ---------------------------- */
  var CSS = ""
    + ".cxai-fab{position:fixed;inset-inline-start:14px;bottom:86px;z-index:99998;display:flex;align-items:center;gap:8px;"
    + "background:linear-gradient(135deg,#0F8B8D,#0B6B6D);color:#fff;border:none;border-radius:999px;padding:12px 18px;"
    + "font-family:'Cairo',inherit;font-weight:800;font-size:15px;box-shadow:0 8px 24px rgba(15,139,141,.38);cursor:pointer}"
    + ".cxai-fab:active{transform:scale(.96)}"
    + ".cxai-fab span.ic{font-size:18px;line-height:1}"
    + ".cxai-sheet{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;background:#E9F3F2;color:#10303A;"
    + "font-family:'Cairo','Segoe UI',Tahoma,sans-serif;direction:rtl}"
    + ".cxai-head{display:flex;align-items:center;gap:10px;padding:14px 16px;background:#10303A;color:#fff;flex:0 0 auto}"
    + ".cxai-head h2{font-size:17px;font-weight:800;margin:0;flex:1}"
    + ".cxai-x{background:rgba(255,255,255,.12);border:none;color:#fff;width:36px;height:36px;border-radius:12px;font-size:18px;cursor:pointer}"
    + ".cxai-tabs{display:flex;gap:6px;padding:10px 12px 0;background:#10303A;flex:0 0 auto}"
    + ".cxai-tab{flex:1;padding:10px 6px;border:none;border-radius:12px 12px 0 0;background:rgba(255,255,255,.10);color:#CFE6E4;"
    + "font-family:inherit;font-weight:700;font-size:14px;cursor:pointer}"
    + ".cxai-tab.on{background:#E9F3F2;color:#10303A}"
    + ".cxai-body{flex:1;overflow-y:auto;padding:14px 14px 28px;-webkit-overflow-scrolling:touch}"
    + ".cxai-body.flex{display:flex;flex-direction:column}.cxai-grow{flex:1 1 auto;min-height:6px}"
    + ".cxai-card{background:rgba(255,255,255,.92);border-radius:18px;padding:14px;margin-bottom:12px;box-shadow:0 1px 3px rgba(16,48,58,.10)}"
    + ".cxai-card h3{margin:0 0 8px;font-size:15px;font-weight:800}"
    + ".cxai-muted{color:#5E7B82;font-size:13px;line-height:1.7}"
    + ".cxai-chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}"
    + ".cxai-chip{padding:8px 12px;border-radius:999px;border:1.5px solid #D3E2E1;background:#fff;font-family:inherit;"
    + "font-weight:600;font-size:13px;color:#10303A;cursor:pointer}"
    + ".cxai-chip:active{background:#DDEEEC}"
    + ".cxai-input,.cxai-area,.cxai-select{width:100%;border:1.5px solid #D3E2E1;border-radius:14px;padding:12px;"
    + "font-family:inherit;font-size:16px;color:#10303A;background:#fff;box-sizing:border-box}"
    + ".cxai-area{min-height:150px;line-height:1.9;font-size:15px}"
    + ".cxai-row{display:flex;gap:8px;align-items:center}"
    + ".cxai-btn{flex:1;border:none;border-radius:14px;padding:13px 10px;font-family:inherit;font-weight:800;font-size:15px;cursor:pointer}"
    + ".cxai-btn.primary{background:#0F8B8D;color:#fff}"
    + ".cxai-btn.dark{background:#10303A;color:#fff}"
    + ".cxai-btn.soft{background:#DDEEEC;color:#0B6B6D}"
    + ".cxai-btn:disabled{opacity:.45}"
    + ".cxai-msg{background:#fff;border-radius:16px;padding:12px 14px;margin-bottom:10px;line-height:1.9;font-size:14.5px;white-space:pre-wrap;word-break:break-word}"
    + ".cxai-msg.me{background:#0F8B8D;color:#fff;margin-inline-start:32px}"
    + ".cxai-msg.ai{margin-inline-end:32px;box-shadow:0 1px 3px rgba(16,48,58,.10)}"
    + ".cxai-msg .who{font-size:11px;opacity:.65;margin-bottom:4px;font-weight:700}"
    + ".cxai-bar{height:9px;border-radius:999px;background:#DDEEEC;overflow:hidden;margin-top:6px}"
    + ".cxai-bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#0F8B8D,#7FE0CF)}"
    + ".cxai-kv{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px dashed #DCEBEA;font-size:14px}"
    + ".cxai-kv:last-child{border-bottom:none}"
    + ".cxai-kv b{font-weight:800}"
    + ".cxai-big{font-size:26px;font-weight:800;letter-spacing:-.5px}"
    + ".cxai-list{max-height:320px;overflow:auto;margin-top:6px}"
    + ".cxai-item{display:flex;justify-content:space-between;gap:8px;padding:9px 4px;border-bottom:1px solid #EAF3F2;font-size:14px;cursor:pointer}"
    + ".cxai-item:last-child{border-bottom:none}"
    + ".cxai-item .nm{font-weight:700}"
    + ".cxai-item .vl{color:#0B6B6D;font-weight:800;white-space:nowrap}"
    + ".cxai-note{font-size:12px;color:#5E7B82;line-height:1.7;margin-top:8px}"
    + ".cxai-warn{background:#FFF6E5;border:1px solid #F3D9A4;color:#7A5410;border-radius:14px;padding:10px 12px;font-size:13px;line-height:1.7}"
    + ".cxai-mic{background:#DDEEEC;color:#0B6B6D;font-size:18px;padding:12px 6px}"
    + ".cxai-mic.rec{background:#B3362E;color:#fff}"
    + ".cxai-confirm{background:#fff;border:1.5px solid #0F8B8D;border-radius:18px;padding:14px;margin-bottom:10px;margin-inline-end:26px;box-shadow:0 2px 10px rgba(15,139,141,.16)}"
    + ".cxai-confirm-t{font-weight:800;font-size:15px;color:#0B6B6D;margin-bottom:8px}"
    + ".cxai-confirm .cxai-input{font-size:15px;padding:10px}"
    + ".cxai-confirm .cxai-select{margin-top:8px;font-size:15px;padding:10px}"
    + ".cxai-tool{flex:1;background:#DDEEEC;color:#0B6B6D;display:flex;align-items:center;justify-content:center;gap:6px;font-size:14px;padding:11px 6px}"
    + ".cxai-tool.rec{background:#B3362E;color:#fff}"
    + ".cxai-table{white-space:pre;overflow-x:auto;direction:rtl;text-align:right;font-family:inherit;font-size:13px;line-height:1.9;background:#F7FBFA;border:1px solid #E2EFEE;border-radius:10px;padding:10px;margin:6px 0}"
    + ".cxai-copy{margin-top:8px;border:none;background:#DDEEEC;color:#0B6B6D;border-radius:10px;padding:8px 12px;font-family:inherit;font-weight:700;font-size:13px;cursor:pointer}";

  function injectCSS() {
    if (document.getElementById("cxai-css")) return;
    var s = document.createElement("style"); s.id = "cxai-css"; s.textContent = CSS;
    document.head.appendChild(s);
  }

  /* ---------------------------- حالة الواجهة ---------------------------- */
  var UI = { tab: "assistant", log: [], draft: { type: "reminder", patientId: "", text: "", note: "" }, q: "", setNote: "" };
  var sheet = null, body = null, tabsEl = null;

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).catch(function () { return copyFallback(t); });
    return Promise.resolve(copyFallback(t));
  }
  function copyFallback(t) {
    var a = document.createElement("textarea"); a.value = t; a.style.position = "fixed"; a.style.opacity = "0";
    document.body.appendChild(a); a.select();
    try { document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(a);
  }
  function waPhone(p) {
    var d = String(p || "").replace(/[^\d]/g, "");
    if (!d) return "";
    if (d.indexOf("0020") === 0) d = d.slice(4);
    else if (d.indexOf("20") === 0 && d.length >= 12) d = d.slice(2);
    else if (d.charAt(0) === "0") d = d.slice(1);
    if (d.length === 10 && d.charAt(0) === "1") d = "20" + d;
    return d;
  }
  function openWA(phone, text) {
    var d = waPhone(phone);
    var url = d ? "https://wa.me/" + d + "?text=" + encodeURIComponent(text) : "https://wa.me/?text=" + encodeURIComponent(text);
    window.open(url, "_blank");
  }

  /* ---------------------------- تبويب: المساعد ---------------------------- */
  var SUGGEST = ["كام عيان النهارده؟", "مين عليه فلوس؟", "مين ماجاش من ٦ شهور؟", "إيه أكتر علاج بتعمله؟", "أحسن أيام الشغل إيه؟", "مواعيد بكرة", "احجز لأحمد بكرة الساعة ٥", "سجل دفعة ٥٠٠"];
  function clean(t) {
    return String(t || "").replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").replace(/^\s*[-*]\s+/gm, "• ").replace(/\n{3,}/g, "\n\n").trim();
  }
  function addMsg(who, text) { UI.log.push({ who: who, text: clean(text) }); }

  var VOICE = { rec: null, chunks: [], stream: null, busy: false };
  function stopStream() {
    try { if (VOICE.stream) VOICE.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    VOICE.stream = null;
  }
  function micReady() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof window.MediaRecorder !== "undefined"); }

  function startVoice() {
    if (VOICE.busy) return;
    if (!qKey()) { addMsg("ai", aiError({ code: "nostt" })); renderAssistant(); return; }
    if (!micReady()) { addMsg("ai", aiError({ code: "nomic" })); renderAssistant(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (st) {
      VOICE.stream = st;
      var mt = "";
      ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].forEach(function (x) {
        if (!mt && window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(x)) mt = x;
      });
      var rec;
      try { rec = mt ? new MediaRecorder(st, { mimeType: mt }) : new MediaRecorder(st); } catch (e) { rec = new MediaRecorder(st); }
      VOICE.rec = rec; VOICE.chunks = [];
      rec.ondataavailable = function (e) { if (e.data && e.data.size) VOICE.chunks.push(e.data); };
      rec.onstop = function () {
        VOICE.busy = true;
        var type = (VOICE.chunks[0] && VOICE.chunks[0].type) || rec.mimeType || "audio/webm";
        var blob = new Blob(VOICE.chunks, { type: type });
        VOICE.rec = null; stopStream();
        if (blob.size < 1500) {
          VOICE.busy = false; addMsg("ai", "التسجيل قصير جدًا. دوس المايك واتكلم ثانية على الأقل."); renderAssistant(); return;
        }
        addMsg("ai", "بسمع…"); renderAssistant();
        transcribe(blob).then(function (txt) {
          UI.log.pop(); VOICE.busy = false;
          addMsg("me", "🎤 " + txt);
          runQuestion(txt);
        }).catch(function (e) {
          UI.log.pop(); VOICE.busy = false;
          addMsg("ai", aiError(e)); renderAssistant();
        });
      };
      rec.start();
      renderAssistant();
    }).catch(function () {
      VOICE.rec = null; stopStream();
      addMsg("ai", aiError({ code: "mic" })); renderAssistant();
    });
  }
  function stopVoice() { if (VOICE.rec) { try { VOICE.rec.stop(); } catch (e) {} } }

  function handlePhoto(file) {
    if (!anyKey()) { addMsg("ai", aiError({ code: "nokey" })); renderAssistant(); return; }
    addMsg("ai", "بقرا الصورة…");
    renderAssistant();
    shrinkImage(file, function (err, dataUrl) {
      if (err) { UI.log.pop(); addMsg("ai", aiError(err)); renderAssistant(); return; }
      askVision("اقرا الصورة دي وطلّع اللي فيها.", dataUrl).then(function (t) {
        UI.log.pop();
        addMsg("ai", t);
        var last = UI.log[UI.log.length - 1];
        last.copy = t; last.ocr = true; last.photoUrl = dataUrl;
        renderAssistant();
      }).catch(function (e) {
        UI.log.pop(); addMsg("ai", aiError(e)); renderAssistant();
      });
    });
  }


  /* ---------------------------- فاتورة مورد / روشتة ورق من صورة: كارت تأكيد قبل أي كتابة ---------------------------- */
  var XT_SYS = "انت بتقرا صورة من عيادة أسنان وبترجّع JSON فقط من غير أي كلام تاني ولا علامات ```. "
    + "انقل الأسماء والأرقام والتواريخ زي ما هي مكتوبة في الصورة بالحرف، بنفس اللغة والإملاء (اسم الصنف إنجليزي يفضل إنجليزي، عربي يفضل عربي)، ممنوع تترجم أو تصلّح أو تختصر أو تستبدل اسم بتاني. "
    + "أي نص أو رقم مش متأكد منه ١٠٠٪ حطه بالشكل (؟النص). لو مش مقروء خالص اكتب (؟غير واضح). ممنوع تخمّن من غير العلامة دي. متضيفش حاجة مش في الصورة.";
  var XT_INV = 'الصورة فاتورة مورد خامات. رجّع JSON بالشكل ده بس: {"supplier":"اسم المورد زي ما هو مكتوب أو فاضي","date":"YYYY-MM-DD أو فاضي","items":[{"name":"اسم الصنف بالحرف زي المكتوب","qty":رقم الكمية المستلمة},...]}. صف لكل صنف. الكمية رقم بس، ولو مش واضحة خليها null. متحطش أسعار.';
  var XT_RX = 'الصورة روشتة ورق. رجّع JSON بالشكل ده بس: {"patient":"اسم المريض زي المكتوب أو فاضي","date":"YYYY-MM-DD أو فاضي","diagnosis":"التشخيص زي المكتوب أو فاضي","meds":["دواء وجرعته بالحرف زي المكتوب",...],"note":"أي ملاحظات تانية مكتوبة أو فاضي"}. سطر لكل دواء بنفس الكتابة.';
  function parseXtJson(t) {
    var a = String(t || "").indexOf("{"), b = String(t || "").lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(String(t).slice(a, b + 1)); } catch (e) { return null; }
  }
  function unsureTxt(v) { return /\(؟|؟غير|\?\s*غير/.test(String(v || "")); }
  function normDate(v) {
    v = String(v || "").replace(/[٠-٩]/g, function (dg) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(dg)); }).trim();
    var m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!m) return "";
    return m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2);
  }
  function startExtract(kind, dataUrl) {
    if (!anyKey()) { addMsg("ai", aiError({ code: "nokey" })); renderAssistant(); return; }
    addMsg("ai", kind === "inv" ? "بقرا الفاتورة…" : "بقرا الروشتة…");
    renderAssistant();
    askVision(kind === "inv" ? XT_INV : XT_RX, dataUrl, XT_SYS).then(function (t) {
      UI.log.pop();
      var j = parseXtJson(t);
      if (!j) { addMsg("ai", "مقدرتش أطلّع بيانات مترتبة من الصورة. جرّب صورة أوضح، أو استخدم «اقرا الصورة» وانسخ النص."); renderAssistant(); return; }
      if (kind === "inv") {
        var items = (Array.isArray(j.items) ? j.items : []).map(function (x) {
          var q = (x && x.qty != null && x.qty !== "") ? num(x.qty) : 0;
          return { name: String((x && x.name) || "").trim(), qty: q > 0 ? q : "", on: true };
        }).filter(function (x) { return x.name; });
        if (!items.length) { addMsg("ai", "مالقيتش أصناف مقروءة في الفاتورة دي."); renderAssistant(); return; }
        UI.log.push({ who: "ai", text: "", action: { type: "inv", items: items, supplier: String(j.supplier || "").trim(), date: normDate(j.date) || today(), state: "pending", note: "" } });
      } else {
        var meds = (Array.isArray(j.meds) ? j.meds : String(j.meds || "").split(/\n/)).map(function (x) { return String(x || "").trim(); }).filter(Boolean);
        var pn = String(j.patient || "").trim(), hits = (pn && !unsureTxt(pn)) ? findPatientsIn(pn) : [];
        var amb = hits.length > 1 && normName(hits[0].name) !== normName(hits[1].name);
        UI.log.push({ who: "ai", text: "", action: { type: "rx", patientId: (hits.length && !amb) ? hits[0].id : "", cands: amb ? hits.slice(0, 6).map(function (x) { return x.id; }) : [], printed: pn, date: normDate(j.date) || today(), diagnosis: String(j.diagnosis || "").trim(), meds: meds.join("\n"), rnote: String(j.note || "").trim(), state: "pending", note: "" } });
      }
      renderAssistant();
    }).catch(function (e) { UI.log.pop(); addMsg("ai", aiError(e)); renderAssistant(); });
  }
  function renderInvCard(m) {
    var a = m.action;
    var c = $("div", "cxai-confirm");
    c.appendChild($("div", "cxai-confirm-t", "تأكيد إضافة فاتورة للمخزون"));
    var und = $("div", "cxai-note"); und.style.fontWeight = "700"; und.style.marginBottom = "6px";
    function cnt() { return a.items.filter(function (x) { return x.on; }).length; }
    function refreshU() { und.textContent = "فهمت كده: فاتورة " + (a.supplier || "مورد") + " فيها " + cnt() + " صنف هتتضاف للمخزون بالأسماء زي ما هي مكتوبة، صح؟"; }
    refreshU(); c.appendChild(und);
    c.appendChild($("div", "cxai-note", "راجع كل اسم وكمية على الفاتورة. أي صنف فيه (؟ لازم تصلّحه أو تشيله."));
    var data = D();
    a.items.forEach(function (it, i) {
      var r = $("div", "cxai-row"); r.style.marginTop = "6px"; r.style.alignItems = "center";
      var cb = $("input"); cb.type = "checkbox"; cb.checked = it.on; cb.style.flex = "0 0 22px";
      cb.onchange = function () { it.on = cb.checked; refreshU(); };
      var nm = $("input", "cxai-input"); nm.value = it.name; nm.setAttribute("dir", "auto");
      if (unsureTxt(it.name)) nm.style.borderColor = "#E8A33D";
      nm.oninput = function () { it.name = nm.value; nm.style.borderColor = unsureTxt(nm.value) ? "#E8A33D" : ""; };
      var q = $("input", "cxai-input"); q.type = "number"; q.inputMode = "decimal"; q.value = it.qty; q.placeholder = "الكمية"; q.style.flex = "0 0 74px";
      q.oninput = function () { it.qty = q.value === "" ? "" : num(q.value); };
      r.appendChild(cb); r.appendChild(nm); r.appendChild(q); c.appendChild(r);
      var ex = stockMatch(data, it.name);
      if (ex) c.appendChild($("div", "cxai-note", "موجود في المخزون وهيتزوّد عليه (الحالي " + (ex.qty == null || ex.qty === "" ? "؟" : ex.qty) + ")"));
    });
    var d2 = $("input", "cxai-input"); d2.type = "date"; d2.value = a.date; d2.style.marginTop = "8px"; d2.onchange = function () { a.date = d2.value; };
    c.appendChild(d2);
    var row = $("div", "cxai-row"); row.style.marginTop = "10px";
    var ok = $("button", "cxai-btn primary", "تأكيد"); ok.onclick = function () { confirmAction(m); };
    var no = $("button", "cxai-btn soft", "إلغاء"); no.onclick = function () { a.state = "cancelled"; m.text = "اتلغى، مفيش حاجة اتسجلت."; renderAssistant(); };
    row.appendChild(ok); row.appendChild(no); c.appendChild(row);
    if (a.note) c.appendChild($("div", "cxai-note", a.note));
    return c;
  }
  function renderRxCard(m) {
    var a = m.action, data = D(), p = patById(data, a.patientId);
    var c = $("div", "cxai-confirm");
    c.appendChild($("div", "cxai-confirm-t", "تأكيد حفظ روشتة في ملف العيان"));
    var und = $("div", "cxai-note"); und.style.fontWeight = "700"; und.style.marginBottom = "6px";
    function refreshU() { var n = String(a.meds || "").split(/\n/).filter(function (x) { return x.trim(); }).length; und.textContent = "فهمت كده: روشتة فيها " + n + " دواء هتتحفظ في ملف " + (patById(D(), a.patientId) ? patById(D(), a.patientId).name : "(العيان لسه ماتحددش)") + "، صح؟"; }
    refreshU(); c.appendChild(und);
    if (a.printed) c.appendChild($("div", "cxai-note", "الاسم المكتوب على الروشتة: " + a.printed));
    var sel = $("select", "cxai-select");
    var o0 = $("option", null, (a.cands && a.cands.length) ? ("فيه " + a.cands.length + " أسماء مطابقة، اختار العيان") : "اختار العيان"); o0.value = ""; sel.appendChild(o0);
    (a.cands || []).forEach(function (id) { var cp = patById(data, id); if (!cp) return; var o = $("option", null, patLabel(data, cp)); o.value = cp.id; sel.appendChild(o); });
    (data.patients || []).filter(function (x) { return (a.cands || []).indexOf(x.id) < 0; }).slice(0, 400).forEach(function (x) { var o = $("option", null, x.name); o.value = x.id; sel.appendChild(o); });
    sel.value = a.patientId || "";
    sel.onchange = function () { a.patientId = sel.value; a.note = ""; refreshU(); };
    sel.style.marginTop = "8px"; c.appendChild(sel);
    var dx = $("input", "cxai-input"); dx.placeholder = "التشخيص"; dx.value = a.diagnosis; dx.style.marginTop = "8px"; dx.oninput = function () { a.diagnosis = dx.value; };
    c.appendChild(dx);
    var md = $("textarea", "cxai-input"); md.rows = 5; md.value = a.meds; md.placeholder = "الأدوية (سطر لكل دواء)"; md.style.marginTop = "8px"; md.setAttribute("dir", "auto");
    md.oninput = function () { a.meds = md.value; refreshU(); };
    c.appendChild(md);
    var nt = $("input", "cxai-input"); nt.placeholder = "ملاحظات"; nt.value = a.rnote; nt.style.marginTop = "8px"; nt.oninput = function () { a.rnote = nt.value; };
    c.appendChild(nt);
    var d2 = $("input", "cxai-input"); d2.type = "date"; d2.value = a.date; d2.style.marginTop = "8px"; d2.onchange = function () { a.date = d2.value; };
    c.appendChild(d2);
    var row = $("div", "cxai-row"); row.style.marginTop = "10px";
    var ok = $("button", "cxai-btn primary", "تأكيد"); ok.onclick = function () { confirmAction(m); };
    var no = $("button", "cxai-btn soft", "إلغاء"); no.onclick = function () { a.state = "cancelled"; m.text = "اتلغى، مفيش حاجة اتسجلت."; renderAssistant(); };
    row.appendChild(ok); row.appendChild(no); c.appendChild(row);
    if (a.note) c.appendChild($("div", "cxai-note", a.note));
    return c;
  }
  function stockNorm(s) { return String(s || "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\u064B-\u0652]/g, "").replace(/\s+/g, " ").trim(); }
  function stockMatch(data, name) {
    var n = stockNorm(name); if (!n) return null;
    var hit = null;
    (data.stock || []).forEach(function (r) {
      if (!r || r.hidden || hit) return;
      var nm = r.name || (String(r.id || "").indexOf("c:") === 0 ? String(r.id).slice(2) : "");
      if (stockNorm(nm) === n) hit = r;
    });
    return hit;
  }
  function writeStockRows(rows, noteTxt) {
    var api = window.__cxApi;
    if (!api || typeof api.set !== "function") return false;
    api.set(function (prev) {
      var next = {}, k;
      for (k in prev) next[k] = prev[k];
      var st = (prev.stock || []).slice();
      rows.forEach(function (r) {
        var idx = -1;
        st.forEach(function (x, i) { if (idx < 0 && x && !x.hidden) { var nm = x.name || (String(x.id || "").indexOf("c:") === 0 ? String(x.id).slice(2) : ""); if (stockNorm(nm) === stockNorm(r.name)) idx = i; } });
        if (idx >= 0) {
          var cur = st[idx], q0 = (cur.qty === null || cur.qty === undefined || cur.qty === "" || isNaN(+cur.qty)) ? 0 : +cur.qty;
          var up = {}; for (k in cur) up[k] = cur[k]; up.qty = q0 + r.qty; st[idx] = up;
        } else {
          st.push({ id: newId(), custom: true, name: r.name, qty: r.qty, min: 0, note: noteTxt });
        }
      });
      next.stock = st;
      return next;
    });
    return true;
  }

  function renderActionCard(m) {
    if (m.action.type === "inv") return renderInvCard(m);
    if (m.action.type === "rx") return renderRxCard(m);
    var a = m.action, data = D(), p = patById(data, a.patientId);
    var c = $("div", "cxai-confirm");
    c.appendChild($("div", "cxai-confirm-t", a.type === "appt" ? "تأكيد حجز موعد" : a.type === "exp" ? "تأكيد تسجيل مصروف" : a.type === "case" ? "تأكيد تسجيل علاج" : "تأكيد تسجيل دفعة"));
    var und = $("div", "cxai-note"); und.style.fontWeight = "700"; und.style.marginBottom = "6px";
    function understood() {
      var pn = p ? p.name : "(العيان لسه ماتحددش)";
      if (a.type === "appt") return "فهمت كده: حجز موعد لـ " + pn + " يوم " + (a.date ? weekdayOf(a.date) + " " + arabicDate(a.date) : "؟") + " الساعة " + (a.time || "؟") + "، صح؟";
      if (a.type === "pay") return "فهمت كده: دفعة " + (num(a.amount) > 0 ? money(a.amount) : "(المبلغ ناقص)") + " من " + pn + " بتاريخ " + (a.date ? arabicDate(a.date) : "؟") + "، صح؟";
      if (a.type === "exp") return "فهمت كده: مصروف " + (num(a.amount) > 0 ? money(a.amount) : "(المبلغ ناقص)") + " تحت «" + (a.category || "أخرى") + "»" + (a.desc ? " (" + a.desc + ")" : "") + " بتاريخ " + (a.date ? arabicDate(a.date) : "؟") + "، صح؟";
      return "فهمت كده: علاج «" + (a.treatment || "؟") + "» لـ " + pn + (a.teeth && a.teeth.length ? " على سن " + a.teeth.join("، ") : "") + " بسعر " + (num(a.amount) > 0 ? money(a.amount) : "(السعر ناقص)") + " بتاريخ " + (a.date ? arabicDate(a.date) : "؟") + "، صح؟";
    }
    function refreshU() { und.textContent = understood(); }
    refreshU(); c.appendChild(und);
    if (a.type !== "exp") {
      var pr = $("div", "cxai-kv");
      pr.appendChild($("span", null, "العيان"));
      pr.appendChild($("b", null, p ? p.name : "مش متحدد"));
      c.appendChild(pr);
    }
    if (a.type !== "exp" && !p) {
      var sel = $("select", "cxai-select");
      var o0 = $("option", null, (a.cands && a.cands.length) ? ("فيه " + a.cands.length + " أسماء مطابقة، اختار العيان") : "اختار العيان"); o0.value = ""; sel.appendChild(o0);
      (a.cands || []).forEach(function (id) { var cp = patById(data, id); if (!cp) return; var o = $("option", null, patLabel(data, cp)); o.value = cp.id; sel.appendChild(o); });
      (data.patients || []).filter(function (x) { return (a.cands || []).indexOf(x.id) < 0; }).slice(0, 400).forEach(function (x) { var o = $("option", null, x.name); o.value = x.id; sel.appendChild(o); });
      sel.onchange = function () { a.patientId = sel.value; a.note = ""; renderAssistant(); };
      sel.style.marginTop = "8px";
      c.appendChild(sel);
    }
    if (a.type === "appt") {
      var r1 = $("div", "cxai-row"); r1.style.marginTop = "8px";
      var d = $("input", "cxai-input"); d.type = "date"; d.value = a.date; d.onchange = function () { a.date = d.value; refreshU(); };
      var t = $("input", "cxai-input"); t.type = "time"; t.value = a.time; t.onchange = function () { a.time = t.value; refreshU(); };
      r1.appendChild(d); r1.appendChild(t); c.appendChild(r1);
      var clash = (data.appointments || []).filter(function (x) { return x.date === a.date && x.time === a.time && !x.done; });
      if (clash.length) c.appendChild($("div", "cxai-warn", "فيه " + clash.length + " موعد تاني في نفس الوقت ده."));
    } else {
      if (a.type === "exp") {
        var cr = $("div", "cxai-chips"); cr.style.marginTop = "8px";
        ["خامات", "معمل", "إيجار", "مرتبات", "أخرى"].forEach(function (cn) {
          var cb = $("button", "cxai-chip" + (a.category === cn ? " on" : ""), cn);
          if (a.category === cn) { cb.style.background = "#10303A"; cb.style.color = "#fff"; cb.style.borderColor = "#10303A"; }
          cb.onclick = function () { a.category = cn; renderAssistant(); };
          cr.appendChild(cb);
        });
        c.appendChild(cr);
        var di = $("input", "cxai-input"); di.placeholder = "بيان (اختياري)"; di.value = a.desc || ""; di.style.marginTop = "8px";
        di.oninput = function () { a.desc = di.value; refreshU(); };
        c.appendChild(di);
      }
      if (a.type === "case") {
        var ti = $("input", "cxai-input"); ti.placeholder = "اسم العلاج"; ti.value = a.treatment || ""; ti.style.marginTop = "8px";
        ti.oninput = function () { a.treatment = ti.value; refreshU(); };
        c.appendChild(ti);
        var te = $("input", "cxai-input"); te.placeholder = "الأسنان (مثال: 16, 17)"; te.value = (a.teeth || []).join(", "); te.style.marginTop = "8px";
        te.oninput = function () { a.teeth = String(te.value).replace(/[٠-٩]/g, function (dg) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(dg)); }).split(/[^0-9]+/).filter(Boolean).map(Number).filter(function (n) { return n >= 11 && n <= 85; }); refreshU(); };
        c.appendChild(te);
      }
      var r2 = $("div", "cxai-row"); r2.style.marginTop = "8px";
      var am = $("input", "cxai-input"); am.type = "number"; am.inputMode = "decimal"; am.value = a.amount || ""; am.placeholder = a.type === "case" ? "السعر" : "المبلغ";
      am.oninput = function () { a.amount = num(am.value); refreshU(); };
      var d2 = $("input", "cxai-input"); d2.type = "date"; d2.value = a.date; d2.onchange = function () { a.date = d2.value; refreshU(); };
      r2.appendChild(am); r2.appendChild(d2); c.appendChild(r2);
      var bal = ((balances(data)[a.patientId] || {}).balance) || 0;
      if (p && a.type === "pay") c.appendChild($("div", "cxai-note", "المتبقي عليه دلوقتي: " + money(bal)));
    }
    var row = $("div", "cxai-row"); row.style.marginTop = "10px";
    var ok = $("button", "cxai-btn primary", "تأكيد");
    ok.onclick = function () { confirmAction(m); };
    var no = $("button", "cxai-btn soft", "إلغاء");
    no.onclick = function () { a.state = "cancelled"; m.text = "اتلغى، مفيش حاجة اتسجلت."; renderAssistant(); };
    row.appendChild(ok); row.appendChild(no); c.appendChild(row);
    if (a.note) c.appendChild($("div", "cxai-note", a.note));
    return c;
  }

  function renderAssistant() {
    body.innerHTML = "";
    var card = $("div", "cxai-card");
    card.appendChild($("h3", null, "اسألني عن عيادتك"));
    card.appendChild($("p", "cxai-muted", "اسألني بأي حاجة، أو قولّي: «احجز لأحمد بكرة الساعة ٥»، «سجل دفعة ٥٠٠ لمحمد»، «افتح ملف سارة». أي تسجيل بيظهر كارت تأكيد قبل ما يتكتب. وتقدر تصوّر ورقة مكتوبة بخط اليد وأنا أقراها لك."));
    var chips = $("div", "cxai-chips");
    SUGGEST.forEach(function (s) {
      var c = $("button", "cxai-chip", s);
      c.onclick = function () { ask(s); };
      chips.appendChild(c);
    });
    card.appendChild(chips);
    body.appendChild(card);
    if (!anyKey()) { body.appendChild(keySetupCard()); }

    if (!UI.log.length) addMsg("ai", "أهلاً دكتور 👋 اسألني عن العيادة: عدد العيانين، المتأخرات، المنقطعين، أكتر علاج، أو أي عيان بالاسم. وكمان أقدر أحجز موعد أو أسجل دفعة أو أفتح ملف عيان بكلامك.");
    var wrap = $("div", null);
    UI.log.forEach(function (m) {
      if (m.action && m.action.state === "pending") { wrap.appendChild(renderActionCard(m)); return; }
      if (!m.text) return;
      var b = $("div", "cxai-msg " + (m.who === "me" ? "me" : "ai"));
      b.appendChild($("div", "who", m.who === "me" ? "إنت" : "المساعد"));
      if (m.ocr && m.text.indexOf("|") >= 0) {
        var pre = $("pre", "cxai-table"); pre.textContent = m.text; b.appendChild(pre);
      } else {
        b.appendChild(document.createTextNode(m.text));
      }
      if (m.photoUrl) {
        var pr1 = $("button", "cxai-copy", "📦 دي فاتورة مورد، ضيفها للمخزون"); pr1.onclick = function () { startExtract("inv", m.photoUrl); };
        var pr2 = $("button", "cxai-copy", "📝 دي روشتة، احفظها في ملف عيان"); pr2.onclick = function () { startExtract("rx", m.photoUrl); };
        pr1.style.display = pr2.style.display = "block"; pr1.style.marginTop = "8px"; pr2.style.marginTop = "6px";
        b.appendChild(pr1); b.appendChild(pr2);
      }
      if (m.copy) {
        var cb = $("button", "cxai-copy", "نسخ النص");
        cb.onclick = function () { copyText(m.copy); cb.textContent = "اتنسخ ✓"; };
        b.appendChild(cb);
      }
      wrap.appendChild(b);
    });
    body.appendChild(wrap);

    var grow = $("div", "cxai-grow"); body.appendChild(grow);
    var row = $("div", "cxai-row");
    var inp = $("input", "cxai-input"); inp.placeholder = "اكتب سؤالك…"; inp.value = "";
    inp.setAttribute("enterkeyhint", "send");
    var btn = $("button", "cxai-btn primary", "اسأل"); btn.style.flex = "0 0 78px";
    function go() { var q = inp.value.trim(); if (!q) return; inp.value = ""; ask(q); }
    btn.onclick = go;
    inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } };
    row.appendChild(inp); row.appendChild(btn);
    body.appendChild(row);

    var fileIn = $("input");
    fileIn.type = "file"; fileIn.accept = "image/*"; fileIn.style.display = "none";
    fileIn.onchange = function () {
      var f = fileIn.files && fileIn.files[0];
      try { fileIn.value = ""; } catch (e) {}
      if (f) handlePhoto(f);
    };
    body.appendChild(fileIn);

    var row2 = $("div", "cxai-row"); row2.style.marginTop = "8px";
    var photo = $("button", "cxai-btn cxai-tool");
    photo.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.4"/><path d="M8 6l1.5-2h5L16 6"/></svg><span>صورة من الكاميرا</span>';
    photo.onclick = function () { fileIn.click(); };
    var voice = $("button", "cxai-btn cxai-tool" + (VOICE.rec ? " rec" : ""));
    voice.innerHTML = VOICE.rec
      ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg><span>وقف التسجيل</span>'
      : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" stroke="none"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg><span>اسأل بصوتك</span>';
    voice.onclick = function () { if (VOICE.rec) stopVoice(); else startVoice(); };
    row2.appendChild(photo); row2.appendChild(voice);
    body.appendChild(row2);

    var hint = $("div", "cxai-note");
    var u = usage();
    if (VOICE.rec) hint.textContent = "بسجّل دلوقتي… اتكلم وبعدها دوس ⏹.";
    else if (!anyKey()) hint.textContent = "مفيش مفتاح على الجهاز ده: الأسئلة المحسوبة بتشتغل عادي، والصياغة الحرة محتاجة المفتاح من الكارت اللي فوق.";
    else hint.textContent = "طلبات النهارده: Groq " + u.groq + " من " + Q_DAY + (gKey() ? (" · جيميناي " + u.gemini + " من " + G_DAY) : "") + ". الحسابات والتحليل مابيستهلكوش أي طلب.";
    body.appendChild(hint);
    body.scrollTop = body.scrollHeight;
  }

  /* ---------------------------- العيان بالاسم + سياق السؤال ---------------------------- */
  function normAr(s) {
    return String(s || "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/[\u064B-\u0652\u0640]/g, "")
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/\s+/g, " ").trim().toLowerCase();
  }
  /* تنضيف خاص بالأسماء: الترقيم وأداة التعريف وؤ/ئ */
  function normName(s) {
    return normAr(s).replace(/[^\u0600-\u06FF0-9a-z ]+/g, " ")
      .replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/\s+/g, " ").trim();
  }
  function nameToks(s) {
    return normName(s).split(" ").filter(Boolean).map(function (t) { return t.replace(/^ال/, ""); }).filter(Boolean);
  }
  function digitsOf(s) { return String(s || "").replace(/[^0-9]/g, ""); }
  function edit1(a, b) {
    if (a[0] !== b[0]) return false;
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return diff + (a.length - i) + (b.length - j) <= 1;
  }
  function tokScore(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    var short = a.length <= b.length ? a : b, long = a.length <= b.length ? b : a;
    if (short.length >= 2 && long.indexOf(short) === 0) return 0.9;
    if (short.length >= 3 && long.indexOf(short) > 0) return 0.8;
    if (short.length >= 4 && a.length >= 4 && b.length >= 4 && edit1(a, b)) return 0.55;
    return 0;
  }
  function patientScore(qn, qt, qd, p) {
    var pn = normName(p.name), pd = digitsOf(p.phone), sc = 0;
    if (!pn) return 0;
    if (qd && qd.length >= 3 && pd && pd.indexOf(qd) >= 0) return 130;
    if (qn && pn === qn) sc = 120;
    else if (qn.length >= 3 && qn.indexOf(pn) >= 0) sc = 110;
    if (!sc && qt.length) {
      var pt = nameToks(p.name), best = 0, used = 0;
      qt.forEach(function (a) {
        var one = 0;
        pt.forEach(function (b) { var x = tokScore(a, b); if (x > one) one = x; });
        if (one) { used++; if (one > best) best = one; }
      });
      if (used) sc = 40 + 40 * best + Math.min(used - 1, 2) * 12;
    }
    return sc;
  }
  /* بيدور بالاسم من أي جزء منه، بأي كلمة فيه، وبأرقام التليفون */
  function findPatientsIn(q) {
    var data = D(), qn = normName(q), qt = nameToks(q), qd = digitsOf(q), out = [];
    if (!qn && !qd) return [];
    (data.patients || []).forEach(function (p) {
      var s = patientScore(qn, qt, qd, p);
      if (s >= 60) out.push({ p: p, s: s });
    });
    out.sort(function (a, b) { return b.s - a.s || String(a.p.name).length - String(b.p.name).length; });
    if (out.length) {
      var top = out[0].s;
      out = out.filter(function (x) { return x.s >= top * 0.9; });
    }
    return out.map(function (x) { return x.p; });
  }
  function diceSim(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    var A = [], B = [], i;
    for (i = 0; i < a.length - 1; i++) A.push(a.substr(i, 2));
    for (i = 0; i < b.length - 1; i++) B.push(b.substr(i, 2));
    var hit = 0;
    A.forEach(function (x) { if (B.indexOf(x) >= 0) hit++; });
    return (A.length + B.length) ? (2 * hit) / (A.length + B.length) : 0;
  }
  /* لما مفيش أي تطابق: أقرب الأسماء المسجلة بدل «مش موجود» */
  function closeNames(q, n) {
    var data = D(), qn = normName(q), qt = nameToks(q), out = [];
    (data.patients || []).forEach(function (p) {
      var sc = Math.max(patientScore(qn, qt, "", p), diceSim(qn, normName(p.name)) * 100);
      if (sc > 20) out.push({ p: p, s: sc });
    });
    out.sort(function (a, b) { return b.s - a.s; });
    return out.slice(0, n || 5).map(function (x) { return x.p; });
  }
  function patLabel(data, p) {
    var lv = lastVisit(data, p.id);
    return p.name + (p.phone ? (" · " + p.phone) : "") + (lv ? (" · آخر زيارة " + arabicDate(lv)) : " · مفيش زيارات مسجلة");
  }
  /* بيبعت للموديل اللي السؤال محتاجه عن العيان بس، من غير رقم تليفون إلا لو السؤال عنه */
  function patientContext(q) {
    var data = D(), hits = findPatientsIn(q), qs = String(q || "").trim();
    if (!hits.length) {
      var near = closeNames(q, 5);
      return "السؤال عن عيان بالاسم: «" + qs + "» — مفيش أي عيان مطابق بالاسم ده.\n"
        + "أقرب الأسماء المسجلة: " + (near.length ? near.map(function (x) { return x.name + (x.phone ? " (" + x.phone + ")" : ""); }).join("، ") : "مفيش أسماء قريبة") + "\n"
        + "ماتقولش «مفيش عيان» وخلاص: قول إنك دورت على الاسم ده، واعرض أقرب الأسماء دي، واسأله يقصد مين. ولو الأسماء مش قريبة، اسأله عن جزء تاني من الاسم أو رقم التليفون.";
    }
    if (hits.length > 1 && normName(hits[0].name) !== normName(hits[1].name)) {
      return "السؤال عن عيان بالاسم: «" + qs + "» — فيه " + hits.length + " عيان مطابقين:\n"
        + hits.slice(0, 6).map(function (x, i) { return (i + 1) + ". " + patLabel(data, x); }).join("\n") + "\n"
        + "ماتختارش واحد لوحدك: اعرض الأسماء دي باختصار (الاسم والتليفون وآخر زيارة) واسأله يقصد مين.";
    }
    var p = hits[0], b = balances(data)[p.id] || { billed: 0, paid: 0, balance: 0 }, lines = [];
    lines.push("العيان اللي السؤال عنه: " + p.name + (p.age ? (" | السن: " + p.age) : "") + (p.createdAt ? (" | مسجل من " + p.createdAt) : ""));
    var lv = lastVisit(data, p.id);
    lines.push("آخر زيارة: " + (lv ? lv : "مفيش زيارات مسجلة"));
    var up = (data.appointments || []).filter(function (a) { return a.patientId === p.id && !a.done && a.date >= today(); })
      .sort(function (a, b2) { return (a.date + (a.time || "")) < (b2.date + (b2.time || "")) ? -1 : 1; });
    lines.push("مواعيد جاية: " + (up.length ? up.slice(0, 3).map(function (a) { return a.date + " " + (a.time || ""); }).join("، ") : "مفيش"));
    lines.push("الحساب: فواتير " + Math.round(b.billed) + " | دفع " + Math.round(b.paid) + " | متبقي " + Math.round(b.balance));
    var cs = (data.cases || []).filter(function (c) { return c.patientId === p.id; }).sort(function (a, b2) { return a.date < b2.date ? 1 : -1; }).slice(0, 6);
    lines.push("آخر علاجات: " + (cs.length ? cs.map(function (c) { return c.date + " " + (c.treatment || "") + " (" + Math.round(num(c.price)) + "ج)"; }).join(" | ") : "مفيش"));
    var ps = (data.payments || []).filter(function (c) { return c.patientId === p.id; }).sort(function (a, b2) { return a.date < b2.date ? 1 : -1; }).slice(0, 4);
    lines.push("آخر دفعات: " + (ps.length ? ps.map(function (c) { return c.date + " " + Math.round(num(c.amount)) + "ج"; }).join(" | ") : "مفيش"));
    if (/(تليفون|رقم|موبايل|واتس)/.test(normAr(q))) lines.push("التليفون: " + (p.phone || "مش مسجل"));
    if (p.notes) lines.push("ملاحظات: " + p.notes);
    return lines.join("\n");
  }

  /* ---------------------------- الأفعال: حجز موعد / تسجيل دفعة / فتح ملف ---------------------------- */
  function newId() { return Math.random().toString(36).slice(2, 10); }
  function firstNum(q) {
    var m = String(q || "").replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); }).match(/\d[\d,\.]*/);
    return m ? num(String(m[0]).replace(/,/g, "")) : 0;
  }
  function weekdayIndex(qn) {
    var map = [["الاحد", 0], ["الاتنين", 1], ["الاثنين", 1], ["التلات", 2], ["الثلاثاء", 2], ["الاربع", 3], ["الخميس", 4], ["الجمعه", 5], ["السبت", 6]];
    for (var i = 0; i < map.length; i++) if (qn.indexOf(map[i][0]) >= 0) return map[i][1];
    return -1;
  }
  function parseWhen(q) {
    var qn = normAr(q), m;
    if (/بعد بكره/.test(qn)) return shift(2);
    if (/اول امبارح|اول امس/.test(qn)) return shift(-2);
    if (/امبارح|امس/.test(qn)) return shift(-1);
    if (/(الاسبوع الجاي|الاسبوع اللي جاي|بعد اسبوع)/.test(qn)) return shift(7);
    var wdi = weekdayIndex(qn);
    if (wdi >= 0) {
      var cur = new Date().getDay(), diff;
      if (/(الماضي|اللي فات|اللي عدي|الفايت)/.test(qn)) { diff = cur - wdi; if (diff <= 0) diff += 7; return shift(-diff); }
      diff = wdi - cur; if (diff <= 0) diff += 7; return shift(diff);
    }
    if (/بكره|غدا/.test(qn)) return shift(1);
    if (/النهارده|اليوم/.test(qn)) return today();
    if ((m = qn.match(/بعد\s*(\d+)\s*يوم/))) return shift(+m[1]);
    if ((m = qn.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/))) {
      var y = m[3] ? (+m[3] < 100 ? 2000 + (+m[3]) : +m[3]) : new Date().getFullYear();
      if (+m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return y + "-" + pad(+m[2]) + "-" + pad(+m[1]);
    }
    return "";
  }
  function parseTime(q) {
    var qn = normAr(q), m = qn.match(/الساعه\s*(\d{1,2})(?::(\d{2}))?\s*(ص|صباح|م|مساء|العصر|بالليل|الليل)?/);
    if (!m) m = qn.match(/(\d{1,2})(?::(\d{2}))?\s*(ص|صباح|م|مساء|العصر|بالليل|الليل)/);
    if (!m) return "";
    var h = +m[1], mi = m[2] ? +m[2] : 0, ap = m[3] || "";
    if (h > 23 || mi > 59) return "";
    if (/(م|مساء|العصر|بالليل|الليل)/.test(ap) && h < 12) h += 12;
    else if (/(ص|صباح)/.test(ap) && h === 12) h = 0;
    else if (!ap && h < 12) h += 12;
    return pad(h) + ":" + pad(mi);
  }
  var TREATS = [["كشف", "كشف"], ["حشو", "حشو"], ["خلع", "خلع"], ["تنضيف", "تنضيف"], ["تركيب", "تركيب"], ["عصب", "علاج عصب"], ["زرع", "زرعة"], ["تاج", "تاج"], ["جسر", "جسر"], ["تقويم", "تقويم"], ["تبييض", "تبييض"], ["فينير", "فينير"], ["جراح", "جراحة"]];
  var EXP_CATS = [["معمل", /(معمل|لاب)/], ["إيجار", /(ايجار)/], ["مرتبات", /(مرتب|راتب|ممرض|سكرتير)/], ["خامات", /(خامات|خامه|مواد|بنج|قفاز|حشو|سنون|ابر|ماسك)/]];
  function parseTeeth(q) {
    var out = [], m, rx = /سن\s*(?:رقم\s*)?(\d{2})/g, qn = normAr(q);
    while ((m = rx.exec(qn))) { var n = +m[1]; if (n >= 11 && n <= 85 && out.indexOf(n) < 0) out.push(n); }
    return out;
  }
  function parseAction(q) {
    var qn = normAr(q);
    var verb = /(^|\s)(و)?(احجز|احجزلي|حجز|سجل|سجلي|ضيف|ضيفلي|اضف|اضافه|احسب|افتح|افتحلي|وريني|روح|حط|حطلي|اكتب|اكتبلي|اعمل|اعملي|نزل|عايز|عاوز|عايزه)(\s|$)/.test(qn);
    var expKw = /(مصروف(?!ات)|مصاريف|صرفت|اشتريت|شريت)/.test(qn) && /\d/.test(qn);
    if (!verb && !expKw) return null;
    var type = "", payKw = /(دفعه|دفع|مبلغ|فلوس|حساب)/.test(qn), treatM = null;
    TREATS.forEach(function (t) { if (!treatM && qn.indexOf(t[0]) >= 0) treatM = t; });
    var hasTreat = !!treatM || /(^|\s)علاج(\s|$)/.test(qn);
    if (/(ملف|بيانات|صفحه|بروفايل)/.test(qn) && /(افتح|افتحلي|وريني|روح)/.test(qn)) type = "open";
    else if (expKw) type = "exp";
    else if (/(موعد|احجز|حجز)/.test(qn)) type = "appt";
    else if (hasTreat && !payKw && /(سجل|سجلي|ضيف|ضيفلي|اضف|اضافه|اكتب|اكتبلي|حط|حطلي|اعمل|اعملي|نزل)/.test(qn)) type = "case";
    else if (payKw) type = "pay";
    if (!type) return null;
    if (type === "exp") {
      var cat = "أخرى";
      for (var i = 0; i < EXP_CATS.length; i++) if (EXP_CATS[i][1].test(qn)) { cat = EXP_CATS[i][0]; break; }
      var dm = String(q).replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); }).match(/(?:^|\s)(?:على|علي|عشان|مقابل|ل|لـ)\s+([^\d]+?)\s*(?:\d|$)/);
      return { type: "exp", q: q, hits: [], patient: null, amount: firstNum(q), date: parseWhen(q), time: "", category: cat, desc: dm ? dm[1].replace(/\s+/g, " ").trim() : "" };
    }
    var hits = findPatientsIn(q);
    var act = { type: type, q: q, hits: hits, patient: hits[0] || null, amount: firstNum(q), date: parseWhen(q), time: parseTime(q) };
    if (type === "case") {
      act.teeth = parseTeeth(q);
      act.treatment = treatM ? treatM[1] : "علاج";
      act.amount = firstNum(String(q).replace(/سن\s*(?:رقم\s*)?[\d٠-٩]{2}/g, " "));
    }
    return act;
  }
  function writeRecord(coll, obj) {
    var api = window.__cxApi;
    if (!api || typeof api.set !== "function") return false;
    api.set(function (prev) {
      var next = {}, k;
      for (k in prev) next[k] = prev[k];
      next[coll] = (prev[coll] || []).concat([obj]);
      return next;
    });
    return true;
  }
  function openPatient(pid) {
    var api = window.__cxApi;
    if (!api || typeof api.nav !== "function") {
      addMsg("ai", "مش قادر أفتح الملف من هنا. اقفل النافذة وافتح تبويب العيانين.");
      renderAssistant();
      return;
    }
    closeSheet();
    setTimeout(function () { api.nav("patients", pid); }, 80);
  }
  function startAction(act) {
    if (act.type === "open") {
      if (!act.hits.length) { addMsg("ai", "مين العيان اللي أفتح ملفه؟ اكتب الاسم."); renderAssistant(); return; }
      if (act.hits.length > 1 && String(act.hits[0].name) !== String(act.hits[1].name)) {
        addMsg("ai", "فيه " + act.hits.length + " عيان مطابقين: " + act.hits.slice(0, 5).map(function (x) { return patLabel(D(), x); }).join(" | ") + ". اكتب اسم أوضح أو رقم التليفون.");
        renderAssistant();
        return;
      }
      openPatient(act.hits[0].id);
      return;
    }
    var amb = act.hits.length > 1 && normName(act.hits[0].name) !== normName(act.hits[1].name);
    var item = {
      who: "ai", text: "", action: {
        type: act.type,
        patientId: (act.patient && !amb) ? act.patient.id : "",
        cands: amb ? act.hits.slice(0, 6).map(function (x) { return x.id; }) : [],
        name: (act.patient && !amb) ? act.patient.name : "",
        amount: (act.type === "pay" || act.type === "exp" || act.type === "case") ? (act.amount || 0) : 0,
        date: act.date || (act.type === "appt" ? shift(1) : today()),
        time: act.time || "17:00",
        category: act.category || "", desc: act.desc || "", treatment: act.treatment || "", teeth: act.teeth || [],
        state: "pending", note: ""
      }
    };
    UI.log.push(item);
    renderAssistant();
  }
  function confirmAction(item) {
    var a = item.action, data = D(), p = patById(data, a.patientId);
    if (a.type === "inv") {
      var rows = a.items.filter(function (x) { return x.on; });
      if (!rows.length) { a.note = "مفيش صنف متعلّم عليه."; renderAssistant(); return; }
      var bad = rows.filter(function (x) { return !String(x.name).trim() || unsureTxt(x.name); });
      if (bad.length) { a.note = "فيه اسم مش متأكد منه (؟). صلّحه أو شيل الصنف."; renderAssistant(); return; }
      var noq = rows.filter(function (x) { return !(num(x.qty) > 0); });
      if (noq.length) { a.note = "اكتب الكمية لكل صنف متعلّم."; renderAssistant(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      var wr = rows.map(function (x) { return { name: String(x.name).trim(), qty: num(x.qty) }; });
      if (!writeStockRows(wr, "فاتورة " + (a.supplier || "مورد") + " " + a.date)) { a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني."; renderAssistant(); return; }
      a.state = "done";
      item.text = "اتضاف للمخزون " + wr.length + " صنف من الفاتورة ✓\n" + wr.map(function (x) { return x.name + " × " + x.qty; }).join("\n");
      renderAssistant(); return;
    }
    if (a.type === "rx") {
      if (!p) { a.note = "اختار العيان الأول من القايمة."; renderAssistant(); return; }
      var mt = String(a.meds || "").trim();
      if (!mt) { a.note = "مفيش أدوية مكتوبة."; renderAssistant(); return; }
      if (unsureTxt(mt) || unsureTxt(a.diagnosis)) { a.note = "فيه كلام مش متأكد منه (؟). صلّحه قبل الحفظ."; renderAssistant(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      if (!writeRecord("rxs", { id: newId(), patientId: p.id, date: a.date, diagnosis: String(a.diagnosis || "").trim(), meds: mt, note: String(a.rnote || "").trim(), src: "photo" })) { a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني."; renderAssistant(); return; }
      a.state = "done";
      item.text = "اتحفظت الروشتة في ملف " + p.name + " بتاريخ " + arabicDate(a.date) + " ✓";
      renderAssistant(); return;
    }
    if (!p && a.type !== "exp") { a.note = "اختار العيان الأول من القايمة."; renderAssistant(); return; }
    if (a.type === "exp") {
      var ea = num(a.amount);
      if (!(ea > 0)) { a.note = "اكتب المبلغ الأول."; renderAssistant(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      if (!writeRecord("expenses", { id: newId(), category: a.category || "أخرى", desc: String(a.desc || "").trim(), amount: ea, date: a.date })) {
        a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني.";
        renderAssistant(); return;
      }
      a.state = "done";
      item.text = "اتسجل مصروف " + money(ea) + " (" + (a.category || "أخرى") + (a.desc ? " - " + a.desc : "") + ") بتاريخ " + arabicDate(a.date) + " ✓";
    } else if (a.type === "case") {
      var cp = num(a.price != null ? a.price : a.amount);
      if (!String(a.treatment || "").trim()) { a.note = "اكتب اسم العلاج."; renderAssistant(); return; }
      if (!(cp > 0)) { a.note = "اكتب السعر الأول."; renderAssistant(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      if (!writeRecord("cases", { id: newId(), patientId: p.id, date: a.date, treatment: String(a.treatment).trim(), price: cp, labFee: 0, labName: "", materialsCost: 0, note: "من المساعد", teeth: a.teeth || [], canals: {} })) {
        a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني.";
        renderAssistant(); return;
      }
      a.state = "done";
      item.text = "اتسجل علاج «" + String(a.treatment).trim() + "» لـ " + p.name + " بسعر " + money(cp) + " بتاريخ " + arabicDate(a.date) + ((a.teeth || []).length ? " (سن " + a.teeth.join("، ") + ")" : "") + " ✓" +
        "\nالدفعات ماتسجلتش. لو دفع قولّي «سجل دفعة».";
    } else if (a.type === "appt") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      if (!/^\d{2}:\d{2}$/.test(String(a.time || ""))) { a.note = "الساعة مش مظبوطة."; renderAssistant(); return; }
      if (!writeRecord("appointments", { id: newId(), patientId: p.id, date: a.date, time: a.time, note: "من المساعد" })) {
        a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني.";
        renderAssistant(); return;
      }
      a.state = "done";
      item.text = "اتحجز موعد لـ " + p.name + " يوم " + arabicDate(a.date) + " (" + weekdayOf(a.date) + ") الساعة " + a.time + " ✓";
    } else if (a.type === "pay") {
      var amt = num(a.amount);
      if (!(amt > 0)) { a.note = "اكتب المبلغ الأول."; renderAssistant(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.date || ""))) { a.note = "التاريخ مش مظبوط."; renderAssistant(); return; }
      var before = (balances(data)[p.id] || { balance: 0 }).balance;
      if (!writeRecord("payments", { id: newId(), patientId: p.id, date: a.date, amount: amt, note: "من المساعد" })) {
        a.note = "مش قادر أكتب في التطبيق من هنا. جرّب تقفل النافذة وتفتحها تاني.";
        renderAssistant(); return;
      }
      a.state = "done";
      item.text = "اتسجلت دفعة " + money(amt) + " لـ " + p.name + " بتاريخ " + arabicDate(a.date) + " ✓" +
        "\nالباقي عليه بقى " + money(Math.max(0, before - amt)) + (before - amt < 0 ? " (دفع زيادة عن المطلوب)" : "");
    }
    renderAssistant();
  }


  function ask(q) {
    q = String(q || "").trim();
    if (!q) return;
    addMsg("me", q);
    runQuestion(q);
  }
  var HIST_TURNS = 6, HIST_CHARS = 450;
  function convoHistory(q) {
    var log = UI.log.slice();
    if (log.length && log[log.length - 1].who === "me" && log[log.length - 1].text === clean(q)) log.pop();
    var out = [];
    log.forEach(function (m) {
      if (!m || m.action || !m.text || m.text === "بفكر…") return;
      var t = String(m.text).replace(/\s+/g, " ").slice(0, HIST_CHARS);
      var r = m.who === "me" ? "user" : "assistant";
      if (out.length && out[out.length - 1].role === r) out[out.length - 1].content += " / " + t;
      else out.push({ role: r, content: t });
    });
    out = out.slice(-HIST_TURNS);
    while (out.length && out[0].role !== "user") out.shift();
    return out;
  }
  var AGG_RX = /(مين|كام|اكتر|اقل|اجمالي|اجمال|كل |عدد|المخزون|المعمل|الشهر|الاسبوع|النهارده|بكره|مواعيد|مصروف)/;
  var FOLLOW_RX = /(^|\s)(هو|هي|ده|دي|عليه|عليها|له|لها|ليه|ليها|معاه|معاها|منه|منها|اخر|كمان|وبعدين)(\s|$)/;
  function contextFor(q) {
    var hits = findPatientsIn(q), qn = normAr(q);
    if (hits.length) {
      if (hits.length === 1 || normName(hits[0].name) === normName(hits[1].name)) UI.lastPat = hits[0].id;
      return patientContext(q);
    }
    if (UI.lastPat && UI.log.length > 1 && FOLLOW_RX.test(qn) && !AGG_RX.test(qn)) {
      var lp = patById(D(), UI.lastPat);
      if (lp) return "(متابعة: السؤال ده على نفس العيان اللي اتكلمنا عنه فوق)\n" + patientContext(lp.name);
    }
    if (AGG_RX.test(qn) && !/(عيان|مريض|ملف)/.test(qn)) return "";
    return patientContext(q);
  }
  function runQuestion(q) {
    q = String(q || "").trim();
    if (!q) return;
    var act = parseAction(q);
    if (act) { startAction(act); return; }
    var local = answerLocal(q);
    if (local) { addMsg("ai", local); renderAssistant(); return; }
    if (!anyKey()) {
      addMsg("ai", "السؤال ده محتاج صياغة حرة من الذكاء الاصطناعي، ومفيش مفتاح متسجل على الجهاز ده. حط المفتاح من الكارت اللي فوق («المفتاح مش متسجل») أو من «إعدادات AI». الأسئلة الجاهزة اللي فوق شغالة من غيره.");
      renderAssistant(); return;
    }
    var hist = convoHistory(q);
    addMsg("ai", "بفكر…");
    renderAssistant();
    var ctx = contextFor(q);
    var sys = "أنت مساعد دكتور أسنان مصري شغال جوه برنامج عيادته. المحادثة فيها أسئلة سابقة: لو السؤال متابعة («ومين أكتر واحد؟»، «وكام ده؟») كمّل على نفس الموضوع. جاوب بالعامية المصرية، قصير ومباشر، واعتمد بس على البيانات اللي تحت. متخترعش أي رقم أو تاريخ مش موجود، ولو حاجة مش متسجلة قول إنها مش متسجلة. القرارات الطبية للدكتور، فماتقولش تشخيص نهائي.";
    var prompt = "بيانات العيادة:\n" + digest() + (ctx ? ("\n\n" + ctx) : "") + "\n\nسؤال الدكتور: " + q;
    askAI(prompt, sys, { history: hist }).then(function (t) {
      UI.log.pop(); addMsg("ai", t); renderAssistant();
    }).catch(function (e) {
      UI.log.pop(); addMsg("ai", aiError(e)); renderAssistant();
    });
  }

  /* ---------------------------- تبويب: الرسائل ---------------------------- */
  function candidates(type, data) {
    var out = [], seen = {};
    function push(p, extra) { if (!p || seen[p.id]) return; seen[p.id] = 1; out.push({ patient: p, extra: extra || {} }); }
    if (type === "reminder") {
      (data.appointments || []).filter(function (a) { return !a.done && a.date >= today(); }).sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : 1; })
        .forEach(function (a) { push(patById(data, a.patientId), { date: a.date, time: a.time || "" }); });
    } else if (type === "followup") {
      var from = shift(-14);
      (data.cases || []).filter(function (c) { return c.date >= from && /خلع/.test(String(c.treatment || "")); })
        .forEach(function (c) { push(patById(data, c.patientId), { date: c.date }); });
      if (!out.length) (data.cases || []).filter(function (c) { return c.date >= from; }).forEach(function (c) { push(patById(data, c.patientId), { date: c.date }); });
    } else if (type === "offer") {
      (data.patients || []).forEach(function (p) { if (!p.noPromo && p.phone) push(p); });
    } else if (type === "recall") {
      lapsed(data, 180).forEach(function (x) { push(x.patient, { last: x.last }); });
    } else if (type === "debt") {
      debts(data).list.forEach(function (x) { push(x.patient, { amount: x.balance }); });
    }
    return out;
  }

  function renderMessages() {
    body.innerHTML = "";
    var data = D();
    var c1 = $("div", "cxai-card");
    c1.appendChild($("h3", null, "١) نوع الرسالة"));
    var chips = $("div", "cxai-chips");
    MSG_TYPES.forEach(function (t) {
      var b = $("button", "cxai-chip" + (UI.draft.type === t.id ? " on" : ""), t.label);
      if (UI.draft.type === t.id) { b.style.background = "#10303A"; b.style.color = "#fff"; b.style.borderColor = "#10303A"; }
      b.onclick = function () { UI.draft.type = t.id; UI.draft.patientId = ""; UI.draft.text = ""; renderMessages(); };
      chips.appendChild(b);
    });
    c1.appendChild(chips);
    body.appendChild(c1);

    var list = candidates(UI.draft.type, data);
    var c2 = $("div", "cxai-card");
    c2.appendChild($("h3", null, "٢) لمين؟"));
    if (!list.length) {
      c2.appendChild($("p", "cxai-muted", "مفيش ناس مناسبة للنوع ده دلوقتي في البيانات."));
    } else {
      var search = $("input", "cxai-input"); search.placeholder = "دوّر بالاسم…"; search.value = UI.q || "";
      search.oninput = function () { UI.q = search.value; filter(); };
      c2.appendChild(search);
      var box = $("div", "cxai-list");
      function filter() {
        box.innerHTML = "";
        var q = String(UI.q || "").trim();
        list.filter(function (x) { var qn = normName(q), qd = digitsOf(q), pd = digitsOf(x.patient.phone || ""); return !q || normName(x.patient.name).indexOf(qn) >= 0 || (qd && pd.indexOf(qd) >= 0); }).slice(0, 60).forEach(function (x) {
          var it = $("div", "cxai-item");
          var nm = $("div", "nm", x.patient.name + (x.extra.time ? " · " + arabicDate(x.extra.date) + " " + x.extra.time : x.extra.date ? " · " + arabicDate(x.extra.date) : x.extra.amount ? " · " + money(x.extra.amount) : ""));
          var vl = $("div", "vl", x.patient.phone || "");
          it.appendChild(nm); it.appendChild(vl);
          it.onclick = function () { pick(x); };
          box.appendChild(it);
        });
        if (!box.children.length) box.appendChild($("p", "cxai-muted", "مفيش نتايج بالاسم ده."));
      }
      filter();
      c2.appendChild(box);
    }
    body.appendChild(c2);

    if (UI.draft.patientId) {
      var c3 = $("div", "cxai-card");
      var p = patById(data, UI.draft.patientId);
      c3.appendChild($("h3", null, "٣) الرسالة لـ " + (p ? p.name : "")));
      var ta = $("textarea", "cxai-area"); ta.value = UI.draft.text; ta.dir = "rtl";
      ta.oninput = function () { UI.draft.text = ta.value; };
      c3.appendChild(ta);
      var row1 = $("div", "cxai-row"); row1.style.marginTop = "10px";
      var b1 = $("button", "cxai-btn dark", "✨ حسّنها بالـAI");
      b1.onclick = function () {
        if (!anyKey()) { UI.draft.note = "الصياغة بالذكاء الاصطناعي محتاجة مفتاح. الرسالة الجاهزة شغالة زي ما هي."; renderMessages(); return; }
        b1.disabled = true; b1.textContent = "بصيغ…";
        polishWithAI(UI.draft.text, p ? p.name : "", UI.draft.type).then(function (t) {
          UI.draft.text = t; UI.draft.note = "اتصاغت بالذكاء الاصطناعي. راجعها قبل الإرسال."; renderMessages();
        }).catch(function (e) { UI.draft.note = aiError(e); renderMessages(); });
      };
      row1.appendChild(b1); c3.appendChild(row1);

      var row2 = $("div", "cxai-row"); row2.style.marginTop = "8px";
      var b2 = $("button", "cxai-btn soft", "📋 نسخ");
      b2.onclick = function () { copyText(UI.draft.text); UI.draft.note = "اتنسخت. الصقها في واتساب."; renderMessages(); };
      var b3 = $("button", "cxai-btn primary", "واتساب");
      b3.onclick = function () { openWA(p ? p.phone : "", UI.draft.text); };
      row2.appendChild(b2); row2.appendChild(b3); c3.appendChild(row2);
      if (UI.draft.note) c3.appendChild($("div", "cxai-note", UI.draft.note));
      body.appendChild(c3);
    }
  }

  function pick(x) {
    var data = D();
    UI.draft.patientId = x.patient.id;
    UI.draft.text = tmpl(UI.draft.type, x.patient.name, x.extra, data);
    UI.draft.note = "";
    renderMessages();
  }

  /* ---------------------------- تبويب: التحليل ---------------------------- */
  function bars(rows, max, fmt) {
    var wrap = $("div", null);
    rows.forEach(function (r) {
      var line = $("div", null);
      var top = $("div", "cxai-kv");
      var l = $("div", null, r.label); var v = $("b", null, fmt(r.value));
      top.appendChild(l); top.appendChild(v);
      line.appendChild(top);
      var bar = $("div", "cxai-bar"); var i = $("i");
      i.style.width = Math.max(2, Math.round((r.value / (max || 1)) * 100)) + "%";
      if (r.color) i.style.background = r.color;
      bar.appendChild(i); line.appendChild(bar);
      wrap.appendChild(line);
    });
    return wrap;
  }

  function renderAnalytics() {
    body.innerHTML = "";
    var data = D();
    var t = todayStats(data);

    var c0 = $("div", "cxai-card");
    c0.appendChild($("h3", null, "النهارده · " + arabicDate(t.date) + " (" + weekdayOf(t.date) + ")"));
    var kv = $("div", null);
    [["مواعيد", String(t.appointments)], ["علاجات اتسجلت", String(t.treated)], ["عيان في العيادة", String(t.people)], ["المحصّل", money(t.collected)]].forEach(function (x) {
      var r = $("div", "cxai-kv"); r.appendChild($("span", null, x[0])); r.appendChild($("b", null, x[1])); kv.appendChild(r);
    });
    c0.appendChild(kv);
    if (t.appts.length) {
      c0.appendChild($("p", "cxai-muted", "المواعيد: " + t.appts.map(function (a) { var p = patById(data, a.patientId); return (p ? p.name : "") + (a.time ? " " + a.time : ""); }).join("، ")));
    }
    body.appendChild(c0);

    var wd = byWeekday(data);
    var maxW = Math.max.apply(null, wd.map(function (x) { return x.revenue; }).concat([1]));
    var c1 = $("div", "cxai-card");
    c1.appendChild($("h3", null, "أحسن أيام الشغل"));
    c1.appendChild($("p", "cxai-muted", "بترتيب الفلوس اللي اتسجلت على العلاجات في كل يوم."));
    c1.appendChild(bars(wd.map(function (x) { return { label: x.day + " · " + x.visits + " علاج", value: x.revenue }; }), maxW, money));
    body.appendChild(c1);

    var tr = treatments(data, shift(-365)).slice(0, 6);
    var c2 = $("div", "cxai-card");
    c2.appendChild($("h3", null, "أكتر علاجات ربحًا (سنة)"));
    if (!tr.length) c2.appendChild($("p", "cxai-muted", "مفيش علاجات مسجّلة في آخر سنة."));
    else {
      var maxT = Math.max.apply(null, tr.map(function (x) { return x.profit; }).concat([1]));
      c2.appendChild(bars(tr.map(function (x) { return { label: x.name + " · " + x.count + " مرة", value: x.profit }; }), maxT, money));
      c2.appendChild($("p", "cxai-note", "الربح = سعر العلاج − المعمل − الخامات."));
    }
    body.appendChild(c2);

    var l = lapsed(data, 180);
    var c3 = $("div", "cxai-card");
    c3.appendChild($("h3", null, "منقطعين أكتر من ٦ شهور (" + l.length + ")"));
    if (!l.length) c3.appendChild($("p", "cxai-muted", "مفيش حد منقطع."));
    else {
      var box = $("div", "cxai-list");
      l.slice(0, 15).forEach(function (x) {
        var it = $("div", "cxai-item");
        it.appendChild($("div", "nm", x.patient.name));
        it.appendChild($("div", "vl", x.never ? "مفيش زيارات" : arabicDate(x.last)));
        it.onclick = function () {
          UI.draft.type = "recall"; UI.draft.patientId = x.patient.id;
          UI.draft.text = tmpl("recall", x.patient.name, { last: x.last }, data); UI.draft.note = "";
          UI.tab = "messages"; render();
        };
        box.appendChild(it);
      });
      c3.appendChild(box);
      if (l.length > 15) c3.appendChild($("p", "cxai-note", "وفيه " + (l.length - 15) + " كمان."));
    }
    body.appendChild(c3);

    var mo = monthly(data, 6);
    var maxM = Math.max.apply(null, mo.map(function (x) { return Math.max(x.collected, x.billed); }).concat([1]));
    var c4 = $("div", "cxai-card");
    c4.appendChild($("h3", null, "آخر ٦ شهور · المحصّل"));
    c4.appendChild(bars(mo.map(function (x) { return { label: x.label, value: x.collected }; }), maxM, money));
    var rows = $("div", null);
    mo.slice().reverse().forEach(function (x) {
      var r = $("div", "cxai-kv");
      r.appendChild($("span", null, x.label)); r.appendChild($("b", null, "محصّل " + money(x.collected) + " · فواتير " + money(x.billed)));
      rows.appendChild(r);
    });
    c4.appendChild(rows);
    body.appendChild(c4);

    var db = debts(data);
    var c5 = $("div", "cxai-card");
    c5.appendChild($("h3", null, "المتأخرات (" + db.list.length + " عيان)"));
    c5.appendChild($("p", "cxai-big", money(db.total)));
    var box2 = $("div", "cxai-list");
    db.list.slice(0, 12).forEach(function (x) {
      var it = $("div", "cxai-item");
      it.appendChild($("div", "nm", x.patient.name));
      it.appendChild($("div", "vl", money(x.balance)));
      it.onclick = function () {
        UI.draft.type = "debt"; UI.draft.patientId = x.patient.id;
        UI.draft.text = tmpl("debt", x.patient.name, { amount: x.balance }, data); UI.draft.note = "";
        UI.tab = "messages"; render();
      };
      box2.appendChild(it);
    });
    if (db.list.length) c5.appendChild(box2);
    body.appendChild(c5);
  }

  /* ---------------------------- تبويب: الإعدادات ---------------------------- */
  function keyCard(title, hint, val, onSave, onTest, baked) {
    var c = $("div", "cxai-card");
    c.appendChild($("h3", null, title));
    c.appendChild($("p", "cxai-muted", hint));
    var inp = $("input", "cxai-input");
    inp.type = "password"; inp.placeholder = "الصق المفتاح هنا"; inp.value = val || "";
    inp.style.marginTop = "10px";
    c.appendChild(inp);
    var row = $("div", "cxai-row"); row.style.marginTop = "10px";
    var save = $("button", "cxai-btn primary", "حفظ");
    save.onclick = function () { onSave(inp.value); UI.setNote = inp.value.trim() ? "اتحفظ ✓" : "اتمسح المفتاح."; renderSettings(); };
    var test = $("button", "cxai-btn soft", "امتحان");
    test.onclick = function () {
      test.disabled = true; test.textContent = "بجرّب…";
      onTest().then(function (t) { UI.setNote = "المفتاح شغال ✓ (" + String(t).slice(0, 40) + ")"; renderSettings(); })
        .catch(function (e) { UI.setNote = aiError(e); renderSettings(); });
    };
    row.appendChild(save); row.appendChild(test);
    c.appendChild(row);
    if (baked) c.appendChild($("div", "cxai-note", "المفتاح ده متحفظ على الجهاز ده بس. مسحه من هنا بيمسحه من الجهاز، ومش بيأثر على أي جهاز تاني."));
    return c;
  }

  function renderSettings() {
    body.innerHTML = "";
    var hasQ = !!qKey(), hasG = !!gKey();
    body.appendChild(keyCard("مفتاح Groq (الأساسي)", "ده اللي بيشغّل الأسئلة والصوت، وحصته المجانية ١٠٠٠ طلب في اليوم و٢٠٠٠ دقيقة صوت.", localStorage.getItem(K_QKEY) || "", function (v) { setQKey(v); },
      function () { return askGroq("رد بكلمة واحدة: تمام", "رد بكلمة واحدة بس."); }, hasQ));

    body.appendChild(keyCard("مفتاح Gemini (احتياطي)", "بيشتغل لوحده لو Groq وقع أو خلصت حصته (٢٠ طلب في اليوم).", localStorage.getItem(K_GKEY) || "", function (v) { setGKey(v); },
      function () { return askGemini("رد بكلمة واحدة: تمام", "رد بكلمة واحدة بس."); }, hasG));

    var u = usage();
    var c2 = $("div", "cxai-card");
    c2.appendChild($("h3", null, "الاستخدام النهارده"));
    [["Groq", u.groq + " من " + Q_DAY + (u.deadQ ? " (خلصت)" : "")], ["جيميناي", u.gemini + " من " + G_DAY + (u.deadG ? " (خلصت)" : "")], ["الموديل", Q_MODEL]].forEach(function (x) {
      var r = $("div", "cxai-kv"); r.appendChild($("span", null, x[0])); r.appendChild($("b", null, x[1])); c2.appendChild(r);
    });
    c2.appendChild($("p", "cxai-note", "البرنامج بيسأل Groq الأول، ولو خلصت حصته أو حصلت مشكلة بيحوّل لجيميناي لوحده. الحسابات والتحليل مابيستهلكوش أي طلبات."));
    if (UI.setNote) c2.appendChild($("div", "cxai-note", UI.setNote));
    body.appendChild(c2);

    var c3 = $("div", "cxai-card");
    c3.appendChild($("h3", null, "الخصوصية"));
    c3.appendChild($("div", "cxai-warn", "لما تسأل عن عيان بالاسم، البرنامج بيبعت للموديل اللي السؤال محتاجه بس: الاسم، آخر زيارة، المواعيد الجاية، حسابه، وآخر العلاجات والدفعات. رقم التليفون مابيتبعتش إلا لو سألت عنه. الأسئلة العامة بتبعت أرقام إجمالية من غير أسماء. الخطة المجانية عند جوجل وGroq ممكن يستخدموا النصوص لتدريب موديلاتهم."));
    body.appendChild(c3);

    var c4 = $("div", "cxai-card");
    c4.appendChild($("h3", null, "الصوت"));
    c4.appendChild($("p", "cxai-muted", micReady()
      ? "دوس 🎤 جنب خانة السؤال، اتكلم بالمصري، ودوس ⏹. التسجيل بيتحوّل نص عند Groq وبيتنفذ زي أي سؤال مكتوب."
      : "المتصفح ده مش بيسمح بالتسجيل، فاكتب سؤالك. باقي الحاجات شغالة عادي."));
    body.appendChild(c4);

    var c5 = $("div", "cxai-card");
    c5.appendChild($("h3", null, "عن الميزة"));
    c5.appendChild($("p", "cxai-muted", "قراءة الصور بتشتغل على موديل جيميناي (بيقرا الخط العربي أحسن)، ولو وقع بتتحول لـGroq. أي كلمة أو رقم مش واضح بيتكتب جنبه (؟).\n\nالمساعد والرسائل والتحليل بيشتغلوا من غير نت للأرقام المحسوبة. اللي محتاج نت هو الصياغة الحرة والصوت. الحجز والدفعات بتتكتب في نفس بيانات التطبيق، وبعدها المزامنة بترفعها زي أي إدخال منك."));
    body.appendChild(c5);
  }

  /* ---------------------------- الهيكل ---------------------------- */
  function render() {
    if (!body) return;
    Array.prototype.forEach.call(tabsEl.children, function (b) { b.className = "cxai-tab" + (b.getAttribute("data-t") === UI.tab ? " on" : ""); });
    body.className = "cxai-body" + (UI.tab === "assistant" ? " flex" : "");
    if (UI.tab !== "assistant") body.scrollTop = 0;
    if (UI.tab === "assistant") renderAssistant();
    else if (UI.tab === "messages") renderMessages();
    else if (UI.tab === "analytics") renderAnalytics();
    else renderSettings();
  }

  function openSheet(tab) {
    injectCSS();
    UI.tab = tab || UI.tab;
    if (!sheet) {
      sheet = $("div", "cxai-sheet");
      var head = $("div", "cxai-head");
      head.appendChild($("h2", null, "الذكاء الاصطناعي"));
      var x = $("button", "cxai-x", "✕");
      x.onclick = closeSheet;
      head.appendChild(x);
      sheet.appendChild(head);
      tabsEl = $("div", "cxai-tabs");
      [["assistant", "مساعد"], ["messages", "رسائل"], ["analytics", "تحليل"], ["settings", "إعدادات AI"]].forEach(function (t) {
        var b = $("button", "cxai-tab", t[1]);
        b.setAttribute("data-t", t[0]);
        b.onclick = function () { UI.tab = t[0]; render(); };
        tabsEl.appendChild(b);
      });
      sheet.appendChild(tabsEl);
      body = $("div", "cxai-body");
      sheet.appendChild(body);
      document.body.appendChild(sheet);
    }
    render();
  }
  function closeSheet() { if (sheet && sheet.parentNode) sheet.parentNode.removeChild(sheet); sheet = null; body = null; tabsEl = null; }

  function mount() {
    if (document.querySelector(".cxai-fab")) return;
    if (!document.getElementById("root") || !document.getElementById("root").children.length) return;
    injectCSS();
    var fab = $("button", "cxai-fab");
    fab.setAttribute("aria-label", "الذكاء الاصطناعي");
    var ic = $("span", "ic", "✨");
    fab.appendChild(ic); fab.appendChild(document.createTextNode("AI"));
    fab.onclick = function () { openSheet("assistant"); };
    document.body.appendChild(fab);
  }

  var tries = 0;
  var t = setInterval(function () { mount(); if (document.querySelector(".cxai-fab") || ++tries > 120) clearInterval(t); }, 500);
  if (document.readyState !== "loading") setTimeout(mount, 300);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sheet) closeSheet(); });
})();
