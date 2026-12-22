/* Audible Sync entry point for the bundled Audiobookshelf web client.
   The server injects this script into web-client HTML only. */
(function () {
  if (window.__mbAudibleUI) return;
  window.__mbAudibleUI = true;

  var MARKER = "/audible/ui-inject.js";

  function routerBase() {
    var scripts = document.getElementsByTagName("script");
    for (var i = scripts.length - 1; i >= 0; i--) {
      var src = scripts[i].getAttribute("src") || "";
      var at = src.indexOf(MARKER);
      if (at >= 0) return src.slice(0, at);
    }
    return "";
  }

  var BASE = routerBase();

  function join(path) {
    if (!path || path.charAt(0) !== "/") path = "/" + (path || "");
    return (BASE || "") + path;
  }

  function normalize(path) {
    if (!path) return "/";
    var cut = path.split("?")[0].split("#")[0];
    if (cut.length > 1 && cut.charAt(cut.length - 1) === "/") cut = cut.slice(0, -1);
    return cut || "/";
  }

  function onAccount() {
    return normalize(location.pathname) === normalize(join("/account"));
  }

  function readToken() {
    try {
      var keys = ["token", "accessToken"];
      for (var i = 0; i < keys.length; i++) {
        var value = localStorage.getItem(keys[i]);
        if (value) return value;
      }
    } catch (e) {}
    var parts = (document.cookie || "").split(";");
    for (var j = 0; j < parts.length; j++) {
      var piece = parts[j].replace(/^\s+/, "");
      var eq = piece.indexOf("=");
      if (eq < 1) continue;
      var name = piece.slice(0, eq);
      if (name !== "token" && name !== "accessToken") continue;
      var raw = piece.slice(eq + 1);
      try {
        return decodeURIComponent(raw);
      } catch (e2) {
        return raw;
      }
    }
    return "";
  }

  function api(path, opts) {
    opts = opts || {};
    function call(tok) {
      var headers = { Accept: "application/json" };
      if (tok) headers.Authorization = "Bearer " + tok;
      if (opts.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
      var extra = opts.headers || {};
      for (var key in extra) headers[key] = extra[key];
      return fetch(join(path), {
        method: opts.method || "GET",
        headers: headers,
        body: opts.body,
        credentials: "include"
      });
    }
    return call(readToken()).then(function (res) {
      if (res.status !== 401) return res;
      return fetch(join("/auth/refresh"), { method: "POST", credentials: "include" }).then(function (refreshed) {
        if (!refreshed.ok) return res;
        return refreshed.json().then(function (body) {
          var next = (body.user && body.user.accessToken) || body.accessToken;
          if (next) {
            try { localStorage.setItem("token", next); } catch (e) {}
          }
          return call(readToken());
        });
      });
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (!res.ok) {
          var message = typeof data === "string" && data ? data : (res.status + " " + res.statusText);
          var err = new Error(message);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function summary(status) {
    if (!status || !status.connected) return "Not connected.";
    var market = String(status.marketplace || "").toUpperCase();
    var sync = status.enabled ? "on" : "off";
    var sweep = status.intervalMinutes ? ("every " + status.intervalMinutes + " min") : "off";
    var last = status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : "never";
    var text = "Connected to Audible " + market + " · sync " + sync + " · library sweep " + sweep + " · last sync " + last;
    if (status.lastResult) {
      var result = status.lastResult;
      text += " · pulled " + (result.pulled || 0) + ", pushed " + (result.pushed || 0);
      if (result.error) text += " · " + result.error;
    }
    return text;
  }

  function ensureStyle() {
    if (document.getElementById("mb-audible-style")) return;
    var style = document.createElement("style");
    style.id = "mb-audible-style";
    style.textContent = [
      "#mb-audible-card{margin:1.25rem 0 0;padding-top:1rem;border-top:1px solid rgba(255,255,255,.1);color:#f5f5f4;}",
      "#mb-audible-card h2{font-size:1.125rem;font-weight:600;margin:0 0 .35rem;}",
      "#mb-audible-card p{margin:0 0 .75rem;line-height:1.45;font-size:.875rem;}",
      "#mb-audible-card .mb-muted{color:#a8a29e;}",
      "#mb-audible-card .mb-actions{display:flex;flex-wrap:wrap;gap:.5rem;}",
      "#mb-audible-card a.mb-btn,#mb-audible-card button.mb-btn{font:inherit;text-decoration:none;padding:.5rem .9rem;border-radius:.375rem;border:1px solid #555;cursor:pointer;background:#232323;color:#f5f5f4;}",
      "#mb-audible-card a.mb-btn{background:#4CAF50;border-color:#4CAF50;color:#fff;font-weight:600;}",
      "#mb-audible-card button.mb-btn:disabled{opacity:.55;cursor:default;}",
      "#mb-audible-card .mb-error{color:#fca5a5;}",
      "#mb-audible-card .mb-ok{color:#86efac;}",
      "a#mb-audible-nav{display:inline-flex;align-items:center;height:2rem;margin:0 .25rem;padding:0 .4rem;color:inherit;text-decoration:none;font-size:.75rem;white-space:nowrap;border-radius:.25rem;}",
      "a#mb-audible-nav:hover{color:#e5e7eb;}"
    ].join("");
    (document.head || document.documentElement).appendChild(style);
  }

  function setMsg(text, isError) {
    var el = document.getElementById("mb-audible-msg");
    if (!el) return;
    el.textContent = text || "";
    el.className = isError ? "mb-error" : "mb-ok";
  }

  function applyStatus(status) {
    var el = document.getElementById("mb-audible-status");
    var sync = document.getElementById("mb-audible-sync");
    if (el) el.textContent = summary(status);
    if (sync) sync.hidden = !(status && status.connected);
  }

  function loadStatus() {
    var el = document.getElementById("mb-audible-status");
    var sync = document.getElementById("mb-audible-sync");
    if (!el) return;
    if (!readToken()) {
      el.textContent = "Sign in to manage Audible sync.";
      if (sync) sync.hidden = true;
      return;
    }
    el.textContent = "Loading…";
    api("/api/me/audible").then(function (status) {
      applyStatus(status);
    }).catch(function () {
      el.textContent = "Audible status unavailable.";
      if (sync) sync.hidden = true;
    });
  }

  function buildCard() {
    ensureStyle();
    var card = document.createElement("section");
    card.id = "mb-audible-card";
    card.setAttribute("data-mb-audible", "card");

    var title = document.createElement("h2");
    title.textContent = "Audible Sync";
    var blurb = document.createElement("p");
    blurb.className = "mb-muted";
    blurb.textContent = "Keep Monstrobook and Audible listening positions in sync.";
    var status = document.createElement("p");
    status.id = "mb-audible-status";
    status.textContent = "Loading…";

    var actions = document.createElement("div");
    actions.className = "mb-actions";
    var open = document.createElement("a");
    open.id = "mb-audible-open";
    open.className = "mb-btn";
    open.href = join("/audible");
    open.textContent = "Open Audible Sync";
    open.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      window.location.assign(open.href);
    });
    var sync = document.createElement("button");
    sync.id = "mb-audible-sync";
    sync.className = "mb-btn";
    sync.type = "button";
    sync.hidden = true;
    sync.textContent = "Sync Now";
    sync.addEventListener("click", function () {
      sync.disabled = true;
      setMsg("", false);
      api("/api/me/audible/sync", { method: "POST" }).then(function () {
        return api("/api/me/audible");
      }).then(function (status) {
        applyStatus(status);
        setMsg("Sync finished.", false);
      }).catch(function (err) {
        setMsg(err && err.message ? err.message : "Sync failed.", true);
      }).then(function () {
        sync.disabled = false;
      });
    });
    actions.appendChild(open);
    actions.appendChild(sync);

    var msg = document.createElement("p");
    msg.id = "mb-audible-msg";

    card.appendChild(title);
    card.appendChild(blurb);
    card.appendChild(status);
    card.appendChild(actions);
    card.appendChild(msg);
    return card;
  }

  function accountHost() {
    return document.querySelector("#page-wrapper .max-w-2xl") || document.querySelector("main .max-w-2xl") || document.querySelector(".max-w-2xl");
  }

  function upstreamCard(host) {
    var heads = host.querySelectorAll("h2");
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].closest && heads[i].closest("#mb-audible-card")) continue;
      if ((heads[i].textContent || "").replace(/\s+/g, " ").trim() === "Audible Sync") return true;
    }
    return false;
  }

  function insertCard(host, card) {
    var kids = host.children;
    for (var i = 0; i < kids.length; i++) {
      var text = (kids[i].textContent || "").toLowerCase();
      if (text.indexOf("logout") >= 0 || text.indexOf("log out") >= 0) {
        host.insertBefore(card, kids[i]);
        return;
      }
    }
    host.appendChild(card);
  }

  function ensureCard() {
    if (!onAccount()) {
      var old = document.getElementById("mb-audible-card");
      if (old) old.remove();
      return;
    }
    var host = accountHost();
    if (!host || upstreamCard(host)) return;
    var card = document.getElementById("mb-audible-card");
    if (!card) card = buildCard();
    if (card.parentNode !== host) insertCard(host, card);
    if (card.getAttribute("data-loaded") !== location.pathname) {
      card.setAttribute("data-loaded", location.pathname);
      loadStatus();
    }
  }

  function accountAnchor() {
    var want = normalize(join("/account"));
    var nodes = document.querySelectorAll("a[href]");
    var fallback = null;
    for (var i = 0; i < nodes.length; i++) {
      var a = nodes[i];
      if (a.id === "mb-audible-nav" || a.id === "mb-audible-open") continue;
      if (a.closest && a.closest("#mb-audible-card")) continue;
      var href = a.getAttribute("href") || "";
      var path = href;
      try {
        if (href.indexOf("http://") === 0 || href.indexOf("https://") === 0) path = new URL(href).pathname;
      } catch (e) {}
      if (normalize(path) !== want) continue;
      var bar = a.closest && a.closest("#appbar, header, nav, [role='toolbar']");
      if (bar) return a;
      if (!fallback) fallback = a;
    }
    return fallback;
  }

  function ensureNav() {
    if (document.getElementById("mb-audible-nav")) return;
    var account = accountAnchor();
    if (!account || !account.parentNode) return;
    if (account.closest && account.closest("main, #page-wrapper, #mb-audible-card")) return;
    ensureStyle();
    var link = document.createElement("a");
    link.id = "mb-audible-nav";
    link.href = join("/audible");
    link.title = "Audible Sync";
    link.setAttribute("aria-label", "Audible Sync");
    link.textContent = "Audible Sync";
    link.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      window.location.assign(link.href);
    });
    account.parentNode.insertBefore(link, account);
  }

  var scheduled = false;
  function render() {
    try {
      ensureNav();
      ensureCard();
    } catch (e) {}
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    var tick = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    tick(function () {
      scheduled = false;
      render();
    });
  }

  var push = history.pushState;
  history.pushState = function () {
    var result = push.apply(this, arguments);
    schedule();
    return result;
  };
  var replace = history.replaceState;
  history.replaceState = function () {
    var result = replace.apply(this, arguments);
    schedule();
    return result;
  };
  window.addEventListener("popstate", schedule);

  function observe() {
    if (!document.body || !window.MutationObserver) return;
    var obs = new MutationObserver(schedule);
    obs.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      schedule();
      observe();
    });
  } else {
    schedule();
    observe();
  }
})();
