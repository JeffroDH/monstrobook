/* Audible Sync card and modal for the bundled Audiobookshelf web client.
   The server injects this script into web-client HTML only. */
(function () {
  if (window.__mbAudibleUI) return;
  window.__mbAudibleUI = true;

  var MARKER = "/audible/ui-inject.js";
  var PRESETS = ["0", "15", "30", "60", "360", "720", "1440"];
  var statusCache = null;
  var modalOpen = false;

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
      if (opts.body) headers["Content-Type"] = "application/json";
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

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var key in attrs) {
        if (key === "className") node.className = attrs[key];
        else if (key === "text") node.textContent = attrs[key];
        else node.setAttribute(key, attrs[key]);
      }
    }
    if (text != null) node.textContent = text;
    return node;
  }

  function when(ms) {
    return ms ? new Date(ms).toLocaleString() : "never";
  }

  function resultText(result) {
    if (!result) return "no sync yet";
    var text = "pulled " + (result.pulled || 0) + ", pushed " + (result.pushed || 0) +
      ", skipped " + (result.skipped || 0) + ", unmatched " + (result.unmatched || 0) +
      ", failed " + (result.failed || 0);
    if (result.error) text += " · " + result.error;
    return text;
  }

  function cardSummary(status) {
    if (!status) return "Audible status unavailable.";
    var accounts = status.accounts || [];
    if (!accounts.length) return "No Audible accounts linked.";
    var noun = accounts.length === 1 ? "account" : "accounts";
    var sync = status.enabled ? "on" : "off";
    return accounts.length + " linked " + noun + " · sync " + sync + " · last sync " + when(status.lastSyncAt);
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
      "#mb-audible-card .mb-actions,#mb-audible-modal .mb-actions{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;}",
      ".mb-btn{font:inherit;padding:.45rem .8rem;border-radius:.25rem;border:1px solid #4b5563;cursor:pointer;background:#2e2e2e;color:#f5f5f4;}",
      ".mb-btn-primary{background:#4CAF50;border-color:#4CAF50;color:#fff;font-weight:600;}",
      ".mb-btn:disabled{opacity:.55;cursor:default;}",
      "#mb-audible-card .mb-error,#mb-audible-modal .mb-error{color:#fca5a5;}",
      "#mb-audible-card .mb-ok,#mb-audible-modal .mb-ok{color:#86efac;}",
      "#mb-audible-modal{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(0,0,0,.75);}",
      "#mb-audible-modal .mb-dialog{width:min(42rem,100%);max-height:min(90vh,52rem);display:flex;flex-direction:column;background:#232323;color:#f5f5f4;border:1px solid #111;border-radius:.4rem;box-shadow:0 16px 40px rgba(0,0,0,.45);}",
      "#mb-audible-modal .mb-header{display:flex;align-items:center;gap:.75rem;padding:.7rem .9rem;background:#2e2e2e;border-bottom:1px solid #111;}",
      "#mb-audible-modal .mb-header h2{margin:0;font-size:1.05rem;font-weight:600;flex:1;}",
      "#mb-audible-modal .mb-close{border:0;background:transparent;color:#e5e7eb;font-size:1.4rem;line-height:1;cursor:pointer;padding:.1rem .35rem;}",
      "#mb-audible-modal .mb-close:hover{color:#fff;}",
      "#mb-audible-modal .mb-body{padding:1rem;overflow:auto;}",
      "#mb-audible-modal h3{margin:1rem 0 .5rem;font-size:.95rem;}",
      "#mb-audible-modal p,#mb-audible-modal label{font-size:.875rem;line-height:1.4;}",
      "#mb-audible-modal label{display:block;margin:.7rem 0 .3rem;font-weight:600;}",
      "#mb-audible-modal input,#mb-audible-modal select,#mb-audible-modal textarea{width:100%;box-sizing:border-box;background:#2e2e2e;color:#f5f5f4;border:1px solid #4b5563;border-radius:2px;padding:.45rem .6rem;font:inherit;}",
      "#mb-audible-modal textarea{min-height:5rem;resize:vertical;}",
      "#mb-audible-modal .mb-muted{color:#a8a29e;}",
      "#mb-audible-modal .mb-account{border:1px solid #3f3f46;border-radius:.35rem;padding:.75rem;margin:.6rem 0;background:#2a2a2a;}",
      "#mb-audible-modal .mb-account-head{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;justify-content:space-between;}",
      "#mb-audible-modal .mb-row{display:flex;align-items:center;gap:.6rem;margin:.45rem 0;}",
      "#mb-audible-modal .mb-switch{width:40px;height:20px;border-radius:999px;border:1px solid #111;background:#232323;padding:0;cursor:pointer;position:relative;}",
      "#mb-audible-modal .mb-switch[aria-checked='true']{background:#4CAF50;}",
      "#mb-audible-modal .mb-switch span{display:block;width:16px;height:16px;border-radius:50%;background:#fff;margin:1px;transition:transform .1s;}",
      "#mb-audible-modal .mb-switch[aria-checked='true'] span{transform:translateX(20px);}",
      "#mb-audible-modal .mb-section{margin-top:1rem;padding-top:.75rem;border-top:1px solid rgba(255,255,255,.08);}"
    ].join("");
    (document.head || document.documentElement).appendChild(style);
  }

  function setCardMsg(text, isError) {
    var node = document.getElementById("mb-audible-card-msg");
    if (!node) return;
    node.textContent = text || "";
    node.className = isError ? "mb-error" : "mb-ok";
  }

  function setModalMsg(text, isError) {
    var node = document.getElementById("mb-audible-modal-msg");
    if (!node) return;
    node.textContent = text || "";
    node.className = isError ? "mb-error" : "mb-ok";
  }

  function applyCard(status) {
    statusCache = status;
    var summary = document.getElementById("mb-audible-status");
    var manage = document.getElementById("mb-audible-manage");
    var sync = document.getElementById("mb-audible-sync");
    if (summary) summary.textContent = cardSummary(status);
    var connected = !!(status && status.connected);
    if (manage) manage.textContent = connected ? "Manage Audible Sync" : "Connect Audible";
    if (sync) sync.hidden = !connected;
  }

  function loadCardStatus() {
    var summary = document.getElementById("mb-audible-status");
    if (!summary) return;
    if (!readToken()) {
      summary.textContent = "Sign in to manage Audible sync.";
      var manage = document.getElementById("mb-audible-manage");
      var sync = document.getElementById("mb-audible-sync");
      if (manage) manage.textContent = "Connect Audible";
      if (sync) sync.hidden = true;
      return;
    }
    summary.textContent = "Loading…";
    api("/api/me/audible").then(applyCard).catch(function () {
      summary.textContent = "Audible status unavailable.";
      var sync = document.getElementById("mb-audible-sync");
      if (sync) sync.hidden = true;
    });
  }

  function buildCard() {
    ensureStyle();
    var card = el("section", { id: "mb-audible-card" });
    card.appendChild(el("h2", null, "Audible Sync"));
    card.appendChild(el("p", { className: "mb-muted" }, "Link Audible accounts and keep listening positions in sync."));
    card.appendChild(el("p", { id: "mb-audible-status" }, "Loading…"));
    var actions = el("div", { className: "mb-actions" });
    var manage = el("button", { id: "mb-audible-manage", className: "mb-btn mb-btn-primary", type: "button" }, "Connect Audible");
    manage.addEventListener("click", function () { openModal(); });
    var sync = el("button", { id: "mb-audible-sync", className: "mb-btn", type: "button" }, "Sync Now");
    sync.hidden = true;
    sync.addEventListener("click", function () {
      sync.disabled = true;
      setCardMsg("", false);
      api("/api/me/audible/sync", { method: "POST", body: "{}" }).then(function (result) {
        return api("/api/me/audible").then(function (status) {
          applyCard(status);
          setCardMsg("Sync finished: pulled " + (result.pulled || 0) + ", pushed " + (result.pushed || 0) + ".", false);
        });
      }).catch(function (err) {
        setCardMsg(err && err.message ? err.message : "Sync failed.", true);
      }).then(function () { sync.disabled = false; });
    });
    actions.appendChild(manage);
    actions.appendChild(sync);
    card.appendChild(actions);
    card.appendChild(el("p", { id: "mb-audible-card-msg" }));
    return card;
  }

  function accountHost() {
    return document.querySelector("#page-wrapper .max-w-2xl") || document.querySelector("main .max-w-2xl") || document.querySelector(".max-w-2xl");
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

  function switchControl(checked, label, onToggle) {
    var row = el("div", { className: "mb-row" });
    var btn = el("button", { className: "mb-switch", type: "button", role: "switch" });
    btn.setAttribute("aria-checked", checked ? "true" : "false");
    btn.setAttribute("aria-label", label);
    btn.appendChild(el("span"));
    btn.addEventListener("click", function () {
      var next = btn.getAttribute("aria-checked") !== "true";
      onToggle(next, btn);
    });
    row.appendChild(btn);
    row.appendChild(el("span", null, label));
    return row;
  }

  function closeModal() {
    modalOpen = false;
    var modal = document.getElementById("mb-audible-modal");
    if (modal) modal.remove();
    document.removeEventListener("keydown", onModalKey);
  }

  function onModalKey(ev) {
    if (ev.key === "Escape") closeModal();
  }

  function openModal() {
    ensureStyle();
    closeModal();
    modalOpen = true;
    var modal = el("div", { id: "mb-audible-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "mb-audible-modal-title" });
    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) closeModal();
    });
    var dialog = el("div", { className: "mb-dialog" });
    var header = el("div", { className: "mb-header" });
    header.appendChild(el("h2", { id: "mb-audible-modal-title" }, "Audible Sync"));
    var close = el("button", { className: "mb-close", type: "button", "aria-label": "Close" }, "×");
    close.addEventListener("click", closeModal);
    header.appendChild(close);
    var body = el("div", { className: "mb-body", id: "mb-audible-modal-body" });
    body.appendChild(el("p", { className: "mb-muted" }, "Loading…"));
    dialog.appendChild(header);
    dialog.appendChild(body);
    modal.appendChild(dialog);
    document.body.appendChild(modal);
    document.addEventListener("keydown", onModalKey);
    close.focus();
    refreshModal();
  }

  function refreshModal() {
    var body = document.getElementById("mb-audible-modal-body");
    if (!body || !modalOpen) return;
    if (!readToken()) {
      body.textContent = "";
      body.appendChild(el("p", { className: "mb-error" }, "Sign in to Monstrobook to manage Audible sync."));
      return;
    }
    api("/api/me/audible").then(function (status) {
      statusCache = status;
      applyCard(status);
      renderModal(status);
    }).catch(function (err) {
      body.textContent = "";
      body.appendChild(el("p", { className: "mb-error" }, err && err.message ? err.message : "Audible status unavailable."));
    });
  }

  function renderModal(status) {
    var body = document.getElementById("mb-audible-modal-body");
    if (!body) return;
    body.textContent = "";
    var accounts = status.accounts || [];

    body.appendChild(el("p", { className: "mb-muted" }, cardSummary(status)));
    body.appendChild(el("h3", null, "Linked accounts"));
    if (!accounts.length) {
      body.appendChild(el("p", { className: "mb-muted" }, "No Audible accounts linked yet."));
    }
    accounts.forEach(function (acc) {
      body.appendChild(accountBlock(acc));
    });

    var add = el("div", { className: "mb-section" });
    add.appendChild(el("h3", null, "Add another Audible account"));
    add.appendChild(el("label", { for: "mb-audible-label" }, "Label (optional)"));
    var label = el("input", { id: "mb-audible-label", type: "text", maxlength: "64", placeholder: "US Personal" });
    add.appendChild(label);
    add.appendChild(el("label", { for: "mb-audible-market" }, "Marketplace"));
    var market = el("select", { id: "mb-audible-market" });
    (status.marketplaces || []).forEach(function (item) {
      var opt = el("option", { value: item.code }, item.code.toUpperCase() + " · amazon." + item.domain);
      market.appendChild(opt);
    });
    add.appendChild(market);
    var start = el("button", { className: "mb-btn mb-btn-primary", type: "button" }, "Open Amazon login");
    start.style.marginTop = ".7rem";
    start.addEventListener("click", function () {
      start.disabled = true;
      api("/api/me/audible/connect", {
        method: "POST",
        body: JSON.stringify({ marketplace: market.value, label: label.value })
      }).then(function (started) {
        window.open(started.loginUrl, "_blank", "noopener");
        setModalMsg("Amazon login opened. Paste the final redirect URL after signing in.", false);
      }).catch(function (err) {
        setModalMsg(err.message || "Could not start Audible login.", true);
      }).then(function () { start.disabled = false; });
    });
    add.appendChild(start);
    add.appendChild(el("p", { className: "mb-muted" }, "After Amazon sign-in, the browser lands on a page-not-found URL. Copy that full URL and paste it below."));
    add.appendChild(el("label", { for: "mb-audible-redirect" }, "Redirect URL"));
    var redirect = el("textarea", { id: "mb-audible-redirect", placeholder: "https://www.amazon.com/ap/maplanding?...openid.oa2.authorization_code=..." });
    add.appendChild(redirect);
    var finish = el("button", { className: "mb-btn", type: "button" }, "Complete");
    finish.style.marginTop = ".7rem";
    finish.addEventListener("click", function () {
      finish.disabled = true;
      api("/api/me/audible/complete", {
        method: "POST",
        body: JSON.stringify({ redirectUrl: redirect.value, label: label.value })
      }).then(function (next) {
        statusCache = next;
        applyCard(next);
        renderModal(next);
        setModalMsg("Audible account connected.", false);
      }).catch(function (err) {
        setModalMsg(err.message || "Could not finish connecting.", true);
        finish.disabled = false;
      });
    });
    add.appendChild(finish);
    body.appendChild(add);

    if (accounts.length) {
      var settings = el("div", { className: "mb-section" });
      settings.appendChild(el("h3", null, "Sync settings"));
      settings.appendChild(switchControl(!!status.enabled, "Audible sync enabled", function (next, btn) {
        btn.setAttribute("aria-checked", next ? "true" : "false");
      }));
      settings.appendChild(el("label", { for: "mb-audible-timeout" }, "Open/play pull timeout (seconds)"));
      var timeout = el("input", { id: "mb-audible-timeout", type: "number", min: "1", max: "30" });
      timeout.value = String(status.pullTimeoutSeconds || 3);
      settings.appendChild(timeout);
      settings.appendChild(el("label", { for: "mb-audible-interval" }, "Scheduled full-library sweep"));
      var interval = el("select", { id: "mb-audible-interval" });
      [
        ["0", "Off (default)"],
        ["1440", "Daily (24 hours)"],
        ["720", "Every 12 hours"],
        ["360", "Every 6 hours"],
        ["60", "Every hour"],
        ["30", "Every 30 minutes"],
        ["15", "Every 15 minutes"],
        ["custom", "Custom interval"]
      ].forEach(function (pair) {
        interval.appendChild(el("option", { value: pair[0] }, pair[1]));
      });
      var customWrap = el("div", { id: "mb-audible-custom-wrap" });
      customWrap.appendChild(el("label", { for: "mb-audible-custom" }, "Custom interval (minutes)"));
      var custom = el("input", { id: "mb-audible-custom", type: "number", min: "5", max: "10080" });
      custom.value = "60";
      customWrap.appendChild(custom);
      if (PRESETS.indexOf(String(status.intervalMinutes)) >= 0) {
        interval.value = String(status.intervalMinutes);
        customWrap.hidden = true;
      } else {
        interval.value = "custom";
        custom.value = String(status.intervalMinutes || 60);
        customWrap.hidden = false;
      }
      interval.addEventListener("change", function () {
        customWrap.hidden = interval.value !== "custom";
      });
      settings.appendChild(interval);
      settings.appendChild(customWrap);
      var save = el("button", { className: "mb-btn mb-btn-primary", type: "button" }, "Save settings");
      var syncAll = el("button", { className: "mb-btn", type: "button" }, "Sync All Now");
      var actions = el("div", { className: "mb-actions" });
      actions.style.marginTop = ".8rem";
      save.addEventListener("click", function () {
        var enabledBtn = settings.querySelector(".mb-switch");
        var minutes = interval.value === "custom" ? Number(custom.value) : Number(interval.value);
        save.disabled = true;
        api("/api/me/audible", {
          method: "PATCH",
          body: JSON.stringify({
            enabled: enabledBtn.getAttribute("aria-checked") === "true",
            intervalMinutes: minutes,
            pullTimeoutSeconds: Number(timeout.value)
          })
        }).then(function (next) {
          statusCache = next;
          applyCard(next);
          renderModal(next);
          setModalMsg("Settings saved.", false);
        }).catch(function (err) {
          setModalMsg(err.message || "Could not save settings.", true);
          save.disabled = false;
        });
      });
      syncAll.addEventListener("click", function () {
        syncAll.disabled = true;
        api("/api/me/audible/sync", { method: "POST", body: "{}" }).then(function (result) {
          return api("/api/me/audible").then(function (next) {
            statusCache = next;
            applyCard(next);
            renderModal(next);
            setModalMsg("Sync finished: pulled " + (result.pulled || 0) + ", pushed " + (result.pushed || 0) + ".", false);
          });
        }).catch(function (err) {
          setModalMsg(err.message || "Sync failed.", true);
          syncAll.disabled = false;
        });
      });
      actions.appendChild(save);
      actions.appendChild(syncAll);
      settings.appendChild(actions);
      body.appendChild(settings);
    }

    body.appendChild(el("p", { id: "mb-audible-modal-msg" }));
  }

  function accountBlock(acc) {
    var block = el("div", { className: "mb-account" });
    var head = el("div", { className: "mb-account-head" });
    var title = el("strong", null, acc.label || "Audible account");
    head.appendChild(title);
    head.appendChild(el("span", { className: "mb-muted" }, String(acc.marketplace || "").toUpperCase()));
    block.appendChild(head);
    block.appendChild(el("p", { className: "mb-muted" }, "Last sync " + when(acc.lastSyncAt) + " · " + resultText(acc.lastResult)));
    block.appendChild(switchControl(!!acc.enabled, "Account enabled", function (next) {
      api("/api/me/audible/accounts/" + encodeURIComponent(acc.id), {
        method: "PATCH",
        body: JSON.stringify({ enabled: next })
      }).then(function (status) {
        statusCache = status;
        applyCard(status);
        renderModal(status);
        setModalMsg("Account updated.", false);
      }).catch(function (err) {
        setModalMsg(err.message || "Could not update account.", true);
      });
    }));

    var renameRow = el("div", { className: "mb-actions" });
    var rename = el("button", { className: "mb-btn", type: "button" }, "Rename");
    var sync = el("button", { className: "mb-btn", type: "button" }, "Sync");
    var disconnect = el("button", { className: "mb-btn", type: "button" }, "Disconnect");
    rename.addEventListener("click", function () {
      var input = block.querySelector("input[data-rename]");
      if (input) return;
      input = el("input", { type: "text", maxlength: "64" });
      input.setAttribute("data-rename", "1");
      input.value = acc.label || "";
      var save = el("button", { className: "mb-btn mb-btn-primary", type: "button" }, "Save name");
      save.addEventListener("click", function () {
        save.disabled = true;
        api("/api/me/audible/accounts/" + encodeURIComponent(acc.id), {
          method: "PATCH",
          body: JSON.stringify({ label: input.value })
        }).then(function (status) {
          statusCache = status;
          applyCard(status);
          renderModal(status);
          setModalMsg("Account renamed.", false);
        }).catch(function (err) {
          setModalMsg(err.message || "Could not rename account.", true);
          save.disabled = false;
        });
      });
      block.appendChild(input);
      block.appendChild(save);
      input.focus();
    });
    sync.addEventListener("click", function () {
      sync.disabled = true;
      api("/api/me/audible/sync", { method: "POST", body: JSON.stringify({ accountId: acc.id }) }).then(function (result) {
        return api("/api/me/audible").then(function (status) {
          statusCache = status;
          applyCard(status);
          renderModal(status);
          setModalMsg("Account sync finished: pulled " + (result.pulled || 0) + ", pushed " + (result.pushed || 0) + ".", false);
        });
      }).catch(function (err) {
        setModalMsg(err.message || "Account sync failed.", true);
        sync.disabled = false;
      });
    });
    disconnect.addEventListener("click", function () {
      if (!window.confirm("Disconnect " + (acc.label || "this Audible account") + "?")) return;
      disconnect.disabled = true;
      api("/api/me/audible/accounts/" + encodeURIComponent(acc.id), { method: "DELETE" }).then(function (status) {
        statusCache = status;
        applyCard(status);
        renderModal(status);
        setModalMsg("Account disconnected.", false);
      }).catch(function (err) {
        setModalMsg(err.message || "Could not disconnect account.", true);
        disconnect.disabled = false;
      });
    });
    renameRow.appendChild(rename);
    renameRow.appendChild(sync);
    renameRow.appendChild(disconnect);
    block.appendChild(renameRow);
    return block;
  }

  function ensureCard() {
    if (!onAccount()) {
      var old = document.getElementById("mb-audible-card");
      if (old) old.remove();
      if (modalOpen) closeModal();
      return;
    }
    var host = accountHost();
    if (!host) return;
    var card = document.getElementById("mb-audible-card");
    if (!card) card = buildCard();
    if (card.parentNode !== host) insertCard(host, card);
    if (card.getAttribute("data-loaded") !== location.pathname) {
      card.setAttribute("data-loaded", location.pathname);
      loadCardStatus();
    }
  }

  var scheduled = false;
  function render() {
    try { ensureCard(); } catch (e) {}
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
