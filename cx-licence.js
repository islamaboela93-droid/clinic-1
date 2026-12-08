/* لوحة تفعيل نسخ الأطباء — النسخة الموقّعة.
   المفتاح الخاص بيتولد على الجهاز ده ويفضل فيه (localStorage) ومش بيتبعت لأي حد.
   كل قرار (تفعيل / إيقاف) بيتحول توكن موقّع، والنسخة اللي عند الدكتور بتتحقق
   منه بالمفتاح العام بس. مفيش أي بيانات عيانين ولا مفاتيح في نسخة الدكتور. */
(function () {
  "use strict";
  if (window.CxLicence && window.CxLicence.v === 2) return;

  var TOPIC = "clinic-lic-9efynm47bgpw";
  var API = "https://ntfy.sh/" + TOPIC;
  var KEYSTORE = "clinic:lic-key";
  var HIDE = { "8pfgayaggy": 1, "gqaycck2vf": 1, "zerrha4bv7": 1, "testdoc01": 1 , "diagtwo002": 1, "diagone001": 1 };
  var box = null, priv = null, pubB64 = "", busy = false, keyErr = null;

  function b64(buf) { var s = "", b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function b64u(buf) { return b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
  function fromB64(s) { var bin = atob(s.replace(/-/g, "+").replace(/_/g, "/")); var u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

  function api(path, opt) {
    return fetch(API + path, opt).then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.text(); });
  }

  /* المفتاح بيتولد مرة واحدة ويفضل محفوظ. المفتاح العام بيتحفظ معاه،
     وعمرنا ما بنحاول نصدّر المفتاح الخاص تاني (ده اللي كان بيوقف اللوحة). */
  function ensureKey() {
    if (priv) return Promise.resolve();
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEYSTORE) || "null"); } catch (e) {}
    if (saved && saved.jwk) {
      if (!saved.pub) {
        keyErr = "المفتاح المحفوظ على الجهاز ده ناقص. محتاج ترجّعه من النسخة الاحتياطية أو تبعت مفتاحك من جديد.";
        return Promise.resolve();
      }
      return crypto.subtle.importKey("jwk", saved.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
        .then(function (k) { priv = k; pubB64 = saved.pub; keyErr = null; })
        .catch(function () {
          priv = null;
          keyErr = "مفتاحك المحفوظ مش مقروء على الجهاز ده، فالموافقة مش هتتوقّع. استرجع النسخة الاحتياطية.";
        });
    }
    return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
      .then(function (kp) {
        priv = kp.privateKey;
        return crypto.subtle.exportKey("spki", kp.publicKey).then(function (spki) {
          pubB64 = b64(spki);
          return crypto.subtle.exportKey("jwk", kp.privateKey).then(function (jwk) {
            try { localStorage.setItem(KEYSTORE, JSON.stringify({ jwk: jwk, pub: pubB64 })); } catch (e) {}
          });
        });
      })
      .catch(function () {
        keyErr = "المتصفح ده مش قادر يوقّع على الجهاز. جرّب تفتح البرنامج من كروم.";
      });
  }

  function signToken(rec, st) {
    var payload = { v: 1, id: rec.id, code: rec.code, st: st, at: Date.now(), exp: Date.now() + 400 * 86400000 };
    var bytes = new TextEncoder().encode(JSON.stringify(payload));
    return crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, bytes).then(function (sig) {
      return b64u(bytes) + "." + b64u(sig);
    });
  }

  function publishToken(tok, id, st) {
    var body = JSON.stringify({ t: "tok", tok: tok, id: id, st: st, at: Date.now() });
    /* مفيش هيدرز زيادة: الطلب يبقى بسيط من غير preflight، عشان يشتغل على أي متصفح موبايل */
    return api("", { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: body });
  }

  function readAll() {
    return ensureKey().then(function () {
      return api("/json?poll=1&since=24h&_=" + Date.now()).then(function (txt) {
        var reqs = {}, toks = {};
        String(txt || "").split("\n").forEach(function (line) {
          if (!line.trim()) return;
          var ev, m;
          try { ev = JSON.parse(line); } catch (e) { return; }
          if (!ev || !ev.message) return;
          try { m = JSON.parse(ev.message); } catch (e) { return; }
          if (!m || !m.id) return;
          var at = Number(m.at || ev.time * 1000 || 0);
          if (m.t === "req") {
            if (!reqs[m.id] || at >= reqs[m.id].at) reqs[m.id] = { id: m.id, code: m.code || String(m.id).slice(0, 6).toUpperCase(), at: at };
          } else if (m.t === "tok" && m.tok) {
            if (!toks[m.id] || at >= toks[m.id].at) toks[m.id] = { tok: m.tok, at: at, st: m.st };
          }
        });
        var ids = {}, out = [];
        Object.keys(reqs).forEach(function (k) { ids[k] = 1; });
        Object.keys(toks).forEach(function (k) { ids[k] = 1; });
        Object.keys(ids).forEach(function (id) {
          if (HIDE[id]) return;
          var r = reqs[id] || { id: id, code: String(id).slice(0, 6).toUpperCase(), at: 0 };
          var d = toks[id] || null;
          out.push({ id: id, code: r.code, reqAt: r.at, st: d ? (d.st === "approved" ? "approved" : "stopped") : "pending", decAt: d ? d.at : 0 });
        });
        out.sort(function (a, b) { return (b.reqAt || 0) - (a.reqAt || 0); });
        return out;
      });
    });
  }

  function showError(msg) {
    if (!box) return;
    var b = box.querySelector("[data-lic-body]");
    if (!b) return;
    var old = b.querySelector("[data-lic-err]");
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement("div");
    d.setAttribute("data-lic-err", "1");
    d.style.cssText = "background:#FBE3E3;color:#B03A3A;border:1px solid #F0C4C4;border-radius:12px;padding:10px;font-size:13px;margin:0 0 10px;line-height:1.6";
    d.textContent = msg;
    b.insertBefore(d, b.firstChild);
  }

  /* بيتأكد إن القرار وصل فعلًا للسيرفر، وبيرجع يقرا كذا مرة قبل ما يقول إنه فشل */
  function confirm(id, st, tries) {
    return readAll().then(function (list) {
      var row = null;
      (list || []).forEach(function (x) { if (x.id === id) row = x; });
      render(list);
      if (row && row.st === st) return true;
      if (tries <= 1) {
        showError("الموافقة مابعتتش للسيرفر. اتأكد من النت ودوس «تحديث»، ولو فضلت كده جرّب من متصفح كروم.");
        return false;
      }
      return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return confirm(id, st, tries - 1); });
    }).catch(function () { return false; });
  }

  function decide(id, st) {
    if (busy) return Promise.resolve();
    busy = true;
    var rec = { id: id, code: String(id).slice(0, 6).toUpperCase() };
    return ensureKey()
      .then(function () {
        if (!priv) throw new Error(keyErr || "مفيش مفتاح على الجهاز ده.");
        return signToken(rec, st);
      })
      .then(function (tok) { return publishToken(tok, id, st).then(function () { return tok; }); })
      .then(function () {
        busy = false;
        return confirm(id, st, 4);
      })
      .catch(function (e) {
        busy = false;
        showError(keyErr ? keyErr : "الموافقة مابعتتش. اتأكد من النت وجرّب تاني.");
      });
  }

  function when(ts) {
    if (!ts) return "";
    try {
      var d = new Date(ts);
      return d.toLocaleDateString("ar-EG", { day: "numeric", month: "short" }) + " · " +
        d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { return ""; }
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function render(list, note) {
    if (!box) return;
    var body = box.querySelector("[data-lic-body]");
    var head = box.querySelector("[data-lic-key]");
    if (head) {
      var fp = "";
      try { fp = pubB64.slice(-12); } catch (e) {}
      head.innerHTML = '<div style="font-size:12px;color:#5E7B82;margin:2px 0 6px">مفتاحك (آخر ١٢ حرف): <span style="direction:ltr;font-family:monospace">' + esc(fp) + '</span></div>' +
        '<textarea data-lic-fullkey readonly rows="3" dir="ltr" style="width:100%;box-sizing:border-box;direction:ltr;text-align:left;font-family:monospace;font-size:11px;line-height:1.5;border:1px solid #D7E6E9;border-radius:10px;padding:8px;background:#fff;color:#10303A;word-break:break-all;resize:none;margin:0 0 4px">' + esc(pubB64) + '</textarea>' +
        '<div style="font-size:11px;color:#5E7B82;margin:0 0 8px">ده المفتاح كامل. لو الزرار مش شغال، اضغط على الصندوق مطوّل وانسخه.</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<a data-lic-wa href="https://wa.me/201151726789?text=' + encodeURIComponent(pubB64) + '" target="_blank" rel="noopener" style="flex:1;min-width:120px;text-align:center;text-decoration:none;background:#25D366;color:#fff;border:none;border-radius:12px;padding:9px;font-size:13px;font-weight:700;font-family:inherit">📤 ابعته على واتساب</a>' +
        '<button data-lic-copykey style="flex:1;min-width:120px;background:#0F8B8D;color:#fff;border:none;border-radius:12px;padding:9px;font-size:13px;font-weight:700;font-family:inherit">📤 انسخ مفتاحك</button>' +
        '<button data-lic-backup style="flex:1;min-width:120px;background:#1C5A66;color:#fff;border:none;border-radius:12px;padding:9px;font-size:13px;font-weight:700;font-family:inherit">💾 نسخة احتياطية</button>' +
        '</div>';
      head.querySelector("[data-lic-copykey]").addEventListener("click", function (e) {
        var btn = e.currentTarget || e.target;
        var ta = head.querySelector("[data-lic-fullkey]");
        function ok() { try { btn.textContent = "✓ اتنسخ"; } catch (x) {} }
        function manual() {
          try {
            if (ta) { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); }
            btn.textContent = "انسخه من الصندوق 👆";
          } catch (x) {}
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(pubB64).then(ok, manual);
          } else {
            var t = document.createElement("textarea"); t.value = pubB64; document.body.appendChild(t); t.select(); document.execCommand("copy"); document.body.removeChild(t); ok();
          }
        } catch (err) { manual(); }
      });
      head.querySelector("[data-lic-backup]").addEventListener("click", function () {
        try {
          var saved = JSON.parse(localStorage.getItem(KEYSTORE) || "null");
          var blob = new Blob([JSON.stringify(saved)], { type: "application/json" });
          var a = document.createElement("a");
          a.href = URL.createObjectURL(blob); a.download = "clinic-licence-key.json"; a.click();
        } catch (e) {}
      });
    }
    if (!list || !list.length) {
      body.innerHTML = '<p style="color:#5E7B82;font-size:14px;margin:8px 0">مفيش طلبات تفعيل دلوقتي. أي دكتور يفتح النسخة بتاعته هيظهر هنا على طول.</p>';
    } else {
      body.innerHTML = list.map(function (x) {
        var badge = x.st === "approved" ? '<span style="background:#DCF2E6;color:#1B7A4B;border-radius:8px;padding:2px 8px;font-size:12px">مفعّل</span>'
          : x.st === "stopped" ? '<span style="background:#FBE3E3;color:#B03A3A;border-radius:8px;padding:2px 8px;font-size:12px">موقوف</span>'
          : '<span style="background:#FFF3D6;color:#8A6A16;border-radius:8px;padding:2px 8px;font-size:12px">مستني قرارك</span>';
        return '<div data-lic-row="' + esc(x.id) + '" style="border:1px solid #D7E6E9;border-radius:14px;padding:12px;margin-bottom:10px;background:#fff">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
            '<div style="font-size:20px;font-weight:800;letter-spacing:3px;direction:ltr">' + esc(x.code) + '</div>' + badge + '</div>' +
          '<div style="font-size:12px;color:#5E7B82;margin-bottom:8px">طلب: ' + esc(when(x.reqAt)) +
            (x.decAt ? ' · آخر قرار: ' + esc(when(x.decAt)) : '') + '</div>' +
          '<div style="display:flex;gap:8px">' +
            '<button data-lic-approve="' + esc(x.id) + '" style="flex:1;background:#0F8B8D;color:#fff;border:none;border-radius:12px;padding:10px;font-size:14px;font-weight:700;font-family:inherit">✅ فعّله</button>' +
            '<button data-lic-stop="' + esc(x.id) + '" style="flex:1;background:#B03A3A;color:#fff;border:none;border-radius:12px;padding:10px;font-size:14px;font-weight:700;font-family:inherit">⛔ أوقفه</button>' +
          '</div></div>';
      }).join("");
      body.querySelectorAll("[data-lic-approve]").forEach(function (b) {
        b.addEventListener("click", function () { b.textContent = "…"; decide(b.getAttribute("data-lic-approve"), "approved"); });
      });
      body.querySelectorAll("[data-lic-stop]").forEach(function (b) {
        b.addEventListener("click", function () { b.textContent = "…"; decide(b.getAttribute("data-lic-stop"), "stopped"); });
      });
    }
    if (note) {
      var n = document.createElement("p");
      n.style.cssText = "color:#B03A3A;font-size:13px;margin:6px 0";
      n.textContent = note;
      body.appendChild(n);
    }
  }

  function refresh() {
    return readAll().then(function (list) { render(list); if (keyErr) showError(keyErr); }).catch(function () {
      if (box) box.querySelector("[data-lic-body]").innerHTML = '<p style="color:#B03A3A;font-size:14px">مش قادر يقرا الطلبات. اتأكد من النت وجرب «تحديث».</p>';
    });
  }

  function open() {
    if (box) { box.style.display = "block"; refresh(); return; }
    box = document.createElement("div");
    box.setAttribute("data-cx", "licence-panel");
    box.dir = "rtl";
    box.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:#F4F9FA;color:#10303A;overflow:auto;padding:16px;font-family:'Cairo',system-ui,Tahoma,sans-serif";
    box.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">' +
        '<button data-lic-close style="background:#10303A;color:#fff;border:none;border-radius:12px;padding:9px 14px;font-size:14px;font-weight:700;font-family:inherit">رجوع</button>' +
        '<div style="font-size:17px;font-weight:800">🔑 تفعيل نسخ الأطباء</div>' +
      '</div>' +
      '<p style="font-size:13px;color:#5E7B82;line-height:1.7;margin:0 0 10px">النسخة اللي بتبعت لدكتور بتفتح بالكود اللي بيظهر له. أول ما يفتحها هيظهر هنا كطلب — دوس «فعّله» وهو هيتفتح لوحده. ولو عايز توقفه بعدين دوس «أوقفه».</p>' +
      '<div data-lic-key style="background:#EAF4F6;border-radius:14px;padding:10px;margin-bottom:10px"></div>' +
      '<button data-lic-refresh style="width:100%;background:#fff;border:1px solid #D7E6E9;border-radius:12px;padding:10px;font-size:14px;font-weight:700;font-family:inherit;margin-bottom:12px">🔄 تحديث</button>' +
      '<div data-lic-body></div>';
    document.body.appendChild(box);
    box.querySelector("[data-lic-close]").addEventListener("click", close);
    box.querySelector("[data-lic-refresh]").addEventListener("click", refresh);
    refresh();
  }

  function close() { if (box) { box.parentNode.removeChild(box); box = null; } }

  window.CxLicence = { v: 2, open: open, close: close, list: readAll, decide: decide, topic: TOPIC,
    publicKey: function () { return ensureKey().then(function () { return pubB64; }); } };
})();
