"use strict";
(function () {
  var authToken = null;
  var currentUser = null;
  var setupMode = false;
  var activeTab = "overview";
  var envManaged = false;

  var BOARD_DIRECTORY = [
    { tier: "Tier 01", name: "Mr. Simeon Serverun", role: "Managing Director & Director of Technology and Innovation", slug: "director-simeon-serverun" },
    { tier: "Tier 02", name: "Mr. Ishaq Muhammad Idris", role: "Director of Operations", slug: "director-ishaq-muhammad-idris" },
    { tier: "Tier 03", name: "Miss. Simon Nancy Mshellia", role: "Director of Finance and Budgeting", slug: "director-simon-nancy-mshellia" },
    { tier: "Tier 03", name: "Mr. Abubakar M. Sadiq", role: "Director of Media and Public Relations & Director of Information Security", slug: "director-abubakar-m-sadiq" },
    { tier: "Tier 03", name: "Miss. Abel Priscilla", role: "Director of Project Management", slug: "director-abel-priscilla" },
    { tier: "Tier 03", name: "Mr. Ahmad Abdullahi", role: "Director of Marketing and Sales", slug: "director-ahmad-abdullahi" },
    { tier: "Tier 03", name: "Mr. Ishaya Hakuri", role: "Director of Human Resources", slug: "director-ishaya-hakuri" }
  ];

  var authView = document.getElementById("auth-view");
  var workspaceView = document.getElementById("workspace-view");
  var authForm = document.getElementById("auth-form");
  var authKicker = document.getElementById("auth-kicker");
  var authTitle = document.getElementById("auth-title");
  var authSubtitle = document.getElementById("auth-subtitle");
  var authAlert = document.getElementById("auth-alert");
  var setupNameWrap = document.getElementById("setup-name-wrap");
  var authDisplayName = document.getElementById("auth-display-name");
  var authUsername = document.getElementById("auth-username");
  var authPassword = document.getElementById("auth-password");
  var authConfirm = document.getElementById("auth-confirm");
  var confirmWrap = document.getElementById("confirm-wrap");
  var authSubmit = document.getElementById("auth-submit");
  var userBadge = document.getElementById("user-badge");
  var logoutBtn = document.getElementById("logout-btn");
  var tabUsersBtn = document.getElementById("tab-users-btn");
  var wsError = document.getElementById("ws-error");
  var wsNotice = document.getElementById("ws-notice");
  var refreshBtn = document.getElementById("refresh-btn");
  var resetBtn = document.getElementById("reset-btn");
  var noticeComposePanel = document.getElementById("notice-compose-panel");
  var noticeForm = document.getElementById("notice-form");
  var apkUploadPanel = document.getElementById("apk-upload-panel");
  var apkUploadForm = document.getElementById("apk-upload-form");
  var apkUploadBtn = document.getElementById("apk-upload-btn");
  var createUserForm = document.getElementById("create-user-form");

  function setHidden(el, hide) {
    if (!el) { return; }
    if (hide) { el.classList.add("hidden"); } else { el.classList.remove("hidden"); }
  }

  function showAuthError(msg) {
    authAlert.textContent = msg;
    setHidden(authAlert, !msg);
  }

  function showWorkspaceMessage(errorMsg, okMsg) {
    wsError.textContent = errorMsg || "";
    setHidden(wsError, !errorMsg);
    wsNotice.textContent = okMsg || "";
    setHidden(wsNotice, !okMsg);
  }

  function apiFetch(url, options) {
    var opts = options || {};
    var headers = Object.assign({}, opts.headers || {});
    if (authToken) {
      headers.Authorization = "Bearer " + authToken;
    }
    return fetch(url, Object.assign({}, opts, { headers: headers })).then(function (res) {
      if (res.status === 401 && authToken) {
        signOutLocal("Session expired. Please sign in again.");
      }
      return res;
    });
  }

  function setAuthMode(isSetup, defaultUser) {
    setupMode = isSetup;
    if (isSetup) {
      authKicker.textContent = "FIRST-TIME SETUP";
      authTitle.textContent = "Create Workspace Admin";
      authSubtitle.textContent = "No administrator account exists yet. Create your primary admin login to unlock Silabs Workspace.";
      setHidden(setupNameWrap, false);
      authDisplayName.required = true;
      authPassword.minLength = 8;
      authPassword.autocomplete = "new-password";
      authPassword.placeholder = "Minimum 8 characters";
      authConfirm.required = true;
      setHidden(confirmWrap, false);
      authSubmit.textContent = "Create Admin & Enter Workspace →";
    } else {
      authKicker.textContent = "SILABS WORKSPACE";
      authTitle.textContent = "Sign in to Silabs Workspace";
      authSubtitle.textContent = "Authorized team access for website analytics, director card sharing links, internal notices, and user administration.";
      setHidden(setupNameWrap, true);
      authDisplayName.required = false;
      authPassword.minLength = 1;
      authPassword.autocomplete = "current-password";
      authPassword.placeholder = "Enter password";
      authConfirm.required = false;
      setHidden(confirmWrap, true);
      authSubmit.textContent = "Enter Silabs Workspace →";
    }
    if (defaultUser && !authUsername.value) {
      authUsername.value = defaultUser;
    }
  }

  function signOutLocal(reason) {
    authToken = null;
    currentUser = null;
    activeTab = "overview";
    setHidden(workspaceView, true);
    setHidden(logoutBtn, true);
    setHidden(userBadge, true);
    setHidden(authView, false);
    showWorkspaceMessage("", "");
    showAuthError(reason || "");
  }

  function switchTab(tab) {
    if (tab === "users" && (!currentUser || currentUser.role !== "admin")) {
      tab = "overview";
    }
    activeTab = tab;
    document.querySelectorAll(".workspace-tab").forEach(function (btn) {
      if (btn.getAttribute("data-tab") === tab) {
        btn.classList.add("is-active");
      } else {
        btn.classList.remove("is-active");
      }
    });
    ["overview", "directory", "notices", "apks", "users"].forEach(function (name) {
      setHidden(document.getElementById("panel-" + name), name !== tab);
    });
    if (tab === "overview") { loadAnalytics(); }
    if (tab === "directory") { renderDirectory(); }
    if (tab === "notices") { loadNotices(); }
    if (tab === "apks") { loadApks(); }
    if (tab === "users") { loadUsers(); }
  }

  function renderMetricList(containerId, map, emptyMsg) {
    var container = document.getElementById(containerId);
    container.textContent = "";
    var entries = Object.keys(map || {}).map(function (key) {
      return [key, Number(map[key] || 0)];
    }).sort(function (a, b) {
      return b[1] - a[1];
    }).slice(0, 8);

    if (!entries.length) {
      var p = document.createElement("p");
      p.className = "portal-empty";
      p.textContent = emptyMsg;
      container.appendChild(p);
      return;
    }

    var ul = document.createElement("ul");
    ul.className = "metric-list";
    entries.forEach(function (pair) {
      var li = document.createElement("li");
      var span = document.createElement("span");
      span.textContent = pair[0];
      var strong = document.createElement("strong");
      strong.textContent = String(pair[1]);
      li.appendChild(span);
      li.appendChild(strong);
      ul.appendChild(li);
    });
    container.appendChild(ul);
  }

  function renderSources(referrers, devices) {
    var container = document.getElementById("list-sources");
    container.textContent = "";
    var items = [];
    Object.keys(referrers || {}).sort(function (a, b) {
      return (referrers[b] || 0) - (referrers[a] || 0);
    }).slice(0, 5).forEach(function (k) {
      items.push(["Source: " + k, Number(referrers[k] || 0)]);
    });
    Object.keys(devices || {}).sort(function (a, b) {
      return (devices[b] || 0) - (devices[a] || 0);
    }).slice(0, 5).forEach(function (k) {
      items.push(["Device: " + k, Number(devices[k] || 0)]);
    });

    if (!items.length) {
      var p = document.createElement("p");
      p.className = "portal-empty";
      p.textContent = "No visit source data recorded yet.";
      container.appendChild(p);
      return;
    }

    var ul = document.createElement("ul");
    ul.className = "metric-list";
    items.forEach(function (pair) {
      var li = document.createElement("li");
      var span = document.createElement("span");
      span.textContent = pair[0];
      var strong = document.createElement("strong");
      strong.textContent = String(pair[1]);
      li.appendChild(span);
      li.appendChild(strong);
      ul.appendChild(li);
    });
    container.appendChild(ul);
  }

  function renderChart(days14) {
    var chart = document.getElementById("chart-bars");
    chart.textContent = "";
    var maxVal = 1;
    days14.forEach(function (d) {
      if (d.views > maxVal) { maxVal = d.views; }
    });

    days14.forEach(function (d) {
      var col = document.createElement("div");
      col.className = "chart-col";
      col.title = d.date + ": " + d.views + " views";

      var track = document.createElement("div");
      track.className = "chart-track";
      var fill = document.createElement("div");
      fill.className = "chart-fill";
      var pct = d.views > 0 ? Math.max(6, Math.round((d.views / maxVal) * 100)) : 3;
      fill.style.height = pct + "%";
      track.appendChild(fill);

      var b = document.createElement("b");
      b.textContent = String(d.views);
      var small = document.createElement("small");
      small.textContent = d.date.slice(5);

      col.appendChild(track);
      col.appendChild(b);
      col.appendChild(small);
      chart.appendChild(col);
    });
  }

  function renderRecent(recent) {
    var wrap = document.getElementById("recent-wrap");
    wrap.textContent = "";
    var rows = (recent || []).slice(0, 15);
    if (!rows.length) {
      var p = document.createElement("p");
      p.className = "portal-empty";
      p.textContent = "Activity will appear here as visitors browse silabs.com.ng, share director cards, or start enquiries.";
      wrap.appendChild(p);
      return;
    }

    var holder = document.createElement("div");
    holder.className = "table-wrap";
    var table = document.createElement("table");
    table.className = "portal-table";

    var thead = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Event", "Target / Label", "Device", "Source", "Time (UTC)"].forEach(function (h) {
      var th = document.createElement("th");
      th.textContent = h;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = document.createElement("tbody");
    rows.forEach(function (row) {
      var tr = document.createElement("tr");

      var tdEvent = document.createElement("td");
      var pill = document.createElement("span");
      pill.className = "event-pill";
      pill.textContent = row.type || "";
      tdEvent.appendChild(pill);

      var tdLabel = document.createElement("td");
      tdLabel.textContent = row.label || "";
      var tdDevice = document.createElement("td");
      tdDevice.textContent = row.device || "";
      var tdRef = document.createElement("td");
      tdRef.textContent = row.referrer || "";
      var tdTime = document.createElement("td");
      tdTime.textContent = String(row.timestamp || "").slice(0, 19);

      tr.appendChild(tdEvent);
      tr.appendChild(tdLabel);
      tr.appendChild(tdDevice);
      tr.appendChild(tdRef);
      tr.appendChild(tdTime);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    holder.appendChild(table);
    wrap.appendChild(holder);
  }

  function loadAnalytics() {
    return apiFetch("/api/portal/analytics").then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (data) {
      if (!data) { return; }
      var totals = data.totals || {};
      var views = Number(totals.page_view || 0);
      var shares = Number(totals.director_share || 0);
      var wa = Number(totals.enquiry_whatsapp || 0);
      var email = Number(totals.enquiry_email || 0);
      var products = Number(totals.product_click || 0);

      document.getElementById("kpi-views").textContent = String(views);
      document.getElementById("kpi-views-7").textContent = String(data.views7 || 0) + " in the last 7 days";
      document.getElementById("kpi-shares").textContent = String(shares);
      document.getElementById("kpi-enquiries").textContent = String(wa + email);
      document.getElementById("kpi-enquiry-split").textContent = wa + " WhatsApp · " + email + " Email";
      document.getElementById("kpi-products").textContent = String(products);
      document.getElementById("updated-at").textContent = "Updated " + (data.updatedAt || "");

      renderChart(data.days14 || []);
      renderMetricList("list-directors", data.directors, "No director card share events recorded yet.");
      renderMetricList("list-products", data.products, "No product or partner clicks recorded yet.");
      renderMetricList("list-services", data.services, "No enquiry drafts recorded yet.");
      renderSources(data.referrers, data.devices);
      renderRecent(data.recent);
    });
  }

  function renderDirectory() {
    var grid = document.getElementById("directory-grid");
    grid.textContent = "";
    BOARD_DIRECTORY.forEach(function (dir) {
      var cardUrl = "https://silabs.com.ng/#" + dir.slug;
      var article = document.createElement("article");
      article.className = "dir-item";

      var top = document.createElement("div");
      top.className = "dir-item-top";
      var tier = document.createElement("span");
      tier.className = "event-pill";
      tier.textContent = dir.tier;
      top.appendChild(tier);

      var h3 = document.createElement("h3");
      h3.textContent = dir.name;

      var role = document.createElement("p");
      role.textContent = dir.role;

      var urlBox = document.createElement("div");
      urlBox.className = "dir-url";
      urlBox.textContent = cardUrl;

      var actions = document.createElement("div");
      actions.className = "dir-actions";

      var copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "portal-btn portal-btn-light portal-btn-sm";
      copyBtn.textContent = "Copy link";
      copyBtn.addEventListener("click", function () {
        if (window.navigator && window.navigator.clipboard) {
          window.navigator.clipboard.writeText(cardUrl).then(function () {
            copyBtn.textContent = "Copied!";
            window.setTimeout(function () { copyBtn.textContent = "Copy link"; }, 1800);
          }).catch(function () {});
        }
      });

      var openLink = document.createElement("a");
      openLink.className = "portal-btn portal-btn-light portal-btn-sm";
      openLink.href = "/#" + dir.slug;
      openLink.textContent = "Open card ↗";

      actions.appendChild(copyBtn);
      actions.appendChild(openLink);
      article.appendChild(top);
      article.appendChild(h3);
      article.appendChild(role);
      article.appendChild(urlBox);
      article.appendChild(actions);
      grid.appendChild(article);
    });
  }

  function loadNotices() {
    return apiFetch("/api/portal/notices").then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (data) {
      if (!data) { return; }
      var items = data.notices || [];
      document.getElementById("notices-count").textContent = items.length + " entries";
      var wrap = document.getElementById("notices-list");
      wrap.textContent = "";
      if (!items.length) {
        var empty = document.createElement("p");
        empty.className = "portal-empty";
        empty.textContent = "No workspace notices posted yet.";
        wrap.appendChild(empty);
        return;
      }
      var canEdit = currentUser && (currentUser.role === "admin" || currentUser.role === "editor");
      items.forEach(function (item) {
        var card = document.createElement("article");
        card.className = "notice-card";

        var head = document.createElement("div");
        head.className = "notice-head";
        var left = document.createElement("div");
        var cat = document.createElement("span");
        cat.className = "event-pill";
        cat.textContent = item.category || "General";
        var h3 = document.createElement("h3");
        h3.textContent = item.title || "";
        left.appendChild(cat);
        left.appendChild(h3);
        head.appendChild(left);

        if (canEdit) {
          var delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "portal-btn portal-btn-danger portal-btn-sm";
          delBtn.textContent = "Remove";
          delBtn.addEventListener("click", function () {
            apiFetch("/api/portal/notices/" + encodeURIComponent(item.id), {
              method: "DELETE"
            }).then(function (res) {
              if (res.ok) {
                showWorkspaceMessage("", "Workspace notice removed.");
                loadNotices();
              }
            });
          });
          head.appendChild(delBtn);
        }

        var body = document.createElement("p");
        body.textContent = item.body || "";

        var meta = document.createElement("div");
        meta.className = "notice-meta";
        meta.textContent = "Posted by " + (item.author || "Team") + " · " + String(item.createdAt || "").slice(0, 10);

        card.appendChild(head);
        card.appendChild(body);
        card.appendChild(meta);
        wrap.appendChild(card);
      });
    });
  }

  function formatBytes(bytes) {
    var num = Number(bytes || 0);
    if (num >= 1048576) { return (num / 1048576).toFixed(2) + " MB"; }
    if (num >= 1024) { return (num / 1024).toFixed(1) + " KB"; }
    return num + " B";
  }

  function loadApks() {
    return apiFetch("/api/portal/apks").then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (data) {
      if (!data || !data.apps) { return; }
      var grid = document.getElementById("apks-grid");
      grid.textContent = "";
      var isAdmin = currentUser && currentUser.role === "admin";
      var appsMeta = [
        { id: "ovaai", name: "OvaAI" },
        { id: "minimids", name: "Minimids" }
      ];

      appsMeta.forEach(function (meta) {
        var apk = data.apps[meta.id] || null;
        var card = document.createElement("article");
        card.className = "apk-card";

        var head = document.createElement("div");
        head.className = "apk-card-head";
        var left = document.createElement("div");
        var pill = document.createElement("span");
        pill.className = "event-pill";
        pill.textContent = "ANDROID APK";
        var h3 = document.createElement("h3");
        h3.textContent = meta.name;
        left.appendChild(pill);
        left.appendChild(h3);

        var statusBadge = document.createElement("span");
        statusBadge.className = "status-pill-ws " + (apk ? "status-active" : "status-disabled");
        statusBadge.textContent = apk ? "Ready for download" : "Not uploaded";

        head.appendChild(left);
        head.appendChild(statusBadge);
        card.appendChild(head);

        var info = document.createElement("p");
        info.className = "apk-meta";
        if (apk) {
          info.textContent = "Version " + (apk.version || "1.0.0") + " · " + formatBytes(apk.sizeBytes) + " · Uploaded " + String(apk.updatedAt || "").slice(0, 10);
          card.appendChild(info);

          if (apk.notes) {
            var notes = document.createElement("p");
            notes.className = "apk-notes";
            notes.textContent = apk.notes;
            card.appendChild(notes);
          }

          var actions = document.createElement("div");
          actions.className = "dir-actions";
          var dlLink = document.createElement("a");
          dlLink.className = "portal-btn portal-btn-light portal-btn-sm";
          dlLink.href = apk.downloadUrl;
          dlLink.textContent = "Download APK ↓";
          actions.appendChild(dlLink);

          if (isAdmin) {
            var delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "portal-btn portal-btn-danger portal-btn-sm";
            delBtn.textContent = "Remove APK";
            delBtn.addEventListener("click", function () {
              apiFetch("/api/portal/apks/" + encodeURIComponent(meta.id), {
                method: "DELETE"
              }).then(function (res) {
                if (!res.ok) {
                  showWorkspaceMessage("Could not remove APK.", "");
                  return;
                }
                showWorkspaceMessage("", meta.name + " APK removed.");
                loadApks();
              });
            });
            actions.appendChild(delBtn);
          }
          card.appendChild(actions);
        } else {
          info.textContent = "No APK uploaded yet. The public product card shows an early-access status until an administrator uploads the installer.";
          card.appendChild(info);
        }

        grid.appendChild(card);
      });
    });
  }

  function loadUsers() {
    if (!currentUser || currentUser.role !== "admin") { return Promise.resolve(); }
    return apiFetch("/api/portal/users").then(function (res) {
      if (!res.ok) { return null; }
      return res.json();
    }).then(function (data) {
      if (!data) { return; }
      var users = data.users || [];
      document.getElementById("users-total").textContent = String(users.length);
      document.getElementById("users-active").textContent = String(users.filter(function (u) { return u.active; }).length);
      document.getElementById("users-admins").textContent = String(users.filter(function (u) { return u.active && u.role === "admin"; }).length);
      document.getElementById("users-storage-note").textContent = envManaged ? "Plus env super-admin" : "Stored server-side";

      var wrap = document.getElementById("users-table-wrap");
      wrap.textContent = "";
      if (!users.length) {
        var empty = document.createElement("p");
        empty.className = "portal-empty";
        empty.textContent = "No accounts created yet in users storage.";
        wrap.appendChild(empty);
        return;
      }

      var holder = document.createElement("div");
      holder.className = "table-wrap";
      var table = document.createElement("table");
      table.className = "portal-table";

      var thead = document.createElement("thead");
      var headRow = document.createElement("tr");
      ["Member", "Username", "Role", "Status", "Update Access", "Reset Password", "Remove"].forEach(function (label) {
        var th = document.createElement("th");
        th.textContent = label;
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      table.appendChild(thead);

      var tbody = document.createElement("tbody");
      users.forEach(function (u) {
        var isSelf = currentUser && u.id === currentUser.id;
        var tr = document.createElement("tr");

        var tdName = document.createElement("td");
        var strong = document.createElement("strong");
        strong.textContent = u.displayName || u.username;
        tdName.appendChild(strong);
        if (isSelf) {
          tdName.appendChild(document.createTextNode(" (You)"));
        }

        var tdUser = document.createElement("td");
        tdUser.textContent = u.username;

        var tdRole = document.createElement("td");
        var roleBadge = document.createElement("span");
        roleBadge.className = "role-pill role-pill-" + (u.role || "viewer");
        roleBadge.textContent = String(u.role || "viewer").toUpperCase();
        tdRole.appendChild(roleBadge);

        var tdStatus = document.createElement("td");
        var stBadge = document.createElement("span");
        stBadge.className = "status-pill-ws " + (u.active ? "status-active" : "status-disabled");
        stBadge.textContent = u.active ? "Active" : "Disabled";
        tdStatus.appendChild(stBadge);

        var tdUpdate = document.createElement("td");
        var updateWrap = document.createElement("div");
        updateWrap.className = "user-actions-cell";

        var roleSel = document.createElement("select");
        roleSel.className = "inline-select";
        [["admin", "Admin"], ["editor", "Editor"], ["viewer", "Viewer"]].forEach(function (optPair) {
          var opt = document.createElement("option");
          opt.value = optPair[0];
          opt.textContent = optPair[1];
          if (u.role === optPair[0]) { opt.selected = true; }
          roleSel.appendChild(opt);
        });

        var activeSel = document.createElement("select");
        activeSel.className = "inline-select";
        [["1", "Active"], ["0", "Disabled"]].forEach(function (optPair) {
          var opt = document.createElement("option");
          opt.value = optPair[0];
          opt.textContent = optPair[1];
          if ((u.active ? "1" : "0") === optPair[0]) { opt.selected = true; }
          activeSel.appendChild(opt);
        });

        var saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "portal-btn portal-btn-light portal-btn-sm";
        saveBtn.textContent = "Save";
        saveBtn.addEventListener("click", function () {
          apiFetch("/api/portal/users/" + encodeURIComponent(u.id), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role: roleSel.value, active: activeSel.value === "1" })
          }).then(function (res) {
            return res.json().then(function (json) { return { ok: res.ok, json: json }; });
          }).then(function (result) {
            if (!result.ok) {
              showWorkspaceMessage(result.json.error || "Could not update user.", "");
              return;
            }
            showWorkspaceMessage("", "User access updated.");
            loadUsers();
          });
        });

        updateWrap.appendChild(roleSel);
        updateWrap.appendChild(activeSel);
        updateWrap.appendChild(saveBtn);
        tdUpdate.appendChild(updateWrap);

        var tdPw = document.createElement("td");
        var pwWrap = document.createElement("div");
        pwWrap.className = "user-actions-cell";
        var pwInput = document.createElement("input");
        pwInput.type = "password";
        pwInput.className = "inline-pw-input";
        pwInput.minLength = 8;
        pwInput.maxLength = 128;
        pwInput.placeholder = "New password";
        var pwBtn = document.createElement("button");
        pwBtn.type = "button";
        pwBtn.className = "portal-btn portal-btn-light portal-btn-sm";
        pwBtn.textContent = "Set";
        pwBtn.addEventListener("click", function () {
          if (pwInput.value.length < 8) {
            showWorkspaceMessage("New password must be 8–128 characters.", "");
            return;
          }
          apiFetch("/api/portal/users/" + encodeURIComponent(u.id), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: pwInput.value })
          }).then(function (res) {
            return res.json().then(function (json) { return { ok: res.ok, json: json }; });
          }).then(function (result) {
            if (!result.ok) {
              showWorkspaceMessage(result.json.error || "Could not reset password.", "");
              return;
            }
            pwInput.value = "";
            showWorkspaceMessage("", "Password updated for " + u.username + ".");
          });
        });
        pwWrap.appendChild(pwInput);
        pwWrap.appendChild(pwBtn);
        tdPw.appendChild(pwWrap);

        var tdDel = document.createElement("td");
        if (isSelf) {
          var selfNote = document.createElement("span");
          selfNote.className = "notice-meta";
          selfNote.textContent = "Current session";
          tdDel.appendChild(selfNote);
        } else {
          var delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "portal-btn portal-btn-danger portal-btn-sm";
          delBtn.textContent = "Delete";
          delBtn.addEventListener("click", function () {
            apiFetch("/api/portal/users/" + encodeURIComponent(u.id), {
              method: "DELETE"
            }).then(function (res) {
              return res.json().then(function (json) { return { ok: res.ok, json: json }; });
            }).then(function (result) {
              if (!result.ok) {
                showWorkspaceMessage(result.json.error || "Could not delete user.", "");
                return;
              }
              showWorkspaceMessage("", "User account deleted.");
              loadUsers();
            });
          });
          tdDel.appendChild(delBtn);
        }

        tr.appendChild(tdName);
        tr.appendChild(tdUser);
        tr.appendChild(tdRole);
        tr.appendChild(tdStatus);
        tr.appendChild(tdUpdate);
        tr.appendChild(tdPw);
        tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });

      table.appendChild(tbody);
      holder.appendChild(table);
      wrap.appendChild(holder);
    });
  }

  function enterWorkspace(user) {
    currentUser = user;
    userBadge.textContent = (user.displayName || user.username) + " · " + String(user.role || "").toUpperCase();
    setHidden(userBadge, false);
    setHidden(logoutBtn, false);
    setHidden(authView, true);
    setHidden(workspaceView, false);

    var isAdmin = user.role === "admin";
    var canEdit = isAdmin || user.role === "editor";
    setHidden(tabUsersBtn, !isAdmin);
    setHidden(resetBtn, !isAdmin);
    setHidden(noticeComposePanel, !canEdit);
    setHidden(apkUploadPanel, !isAdmin);

    switchTab("overview");
  }

  fetch("/api/portal/status").then(function (res) {
    return res.json();
  }).then(function (status) {
    envManaged = Boolean(status.envManaged);
    setAuthMode(!status.configured, status.defaultUser || "admin");
  }).catch(function () {
    setAuthMode(false, "admin");
  });

  document.querySelectorAll(".workspace-tab").forEach(function (btn) {
    btn.addEventListener("click", function () {
      showWorkspaceMessage("", "");
      switchTab(btn.getAttribute("data-tab") || "overview");
    });
  });

  authForm.addEventListener("submit", function (event) {
    event.preventDefault();
    showAuthError("");

    var username = authUsername.value.trim();
    var password = authPassword.value;
    var endpoint = setupMode ? "/api/portal/setup" : "/api/portal/login";
    var body = { username: username, password: password };

    if (setupMode) {
      if (password !== authConfirm.value) {
        showAuthError("Passwords do not match.");
        return;
      }
      body.displayName = authDisplayName.value.trim();
      body.confirmPassword = authConfirm.value;
    }

    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().then(function (json) {
        return { ok: res.ok, json: json };
      });
    }).then(function (result) {
      if (!result.ok) {
        showAuthError(result.json.error || "Sign in failed.");
        return;
      }
      authToken = result.json.token;
      authPassword.value = "";
      authConfirm.value = "";
      setAuthMode(false, username);
      enterWorkspace(result.json.user);
    }).catch(function () {
      showAuthError("Unable to reach the server. Please try again.");
    });
  });

  logoutBtn.addEventListener("click", function () {
    signOutLocal("");
  });

  refreshBtn.addEventListener("click", function () {
    showWorkspaceMessage("", "");
    loadAnalytics();
  });

  resetBtn.addEventListener("click", function () {
    apiFetch("/api/portal/analytics/reset", {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" }
    }).then(function (res) {
      if (!res.ok) {
        showWorkspaceMessage("Only administrators can reset analytics counters.", "");
        return;
      }
      showWorkspaceMessage("", "Analytics counters have been reset.");
      loadAnalytics();
    });
  });

  if (noticeForm) {
    noticeForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var title = document.getElementById("notice-title").value.trim();
      var category = document.getElementById("notice-category").value;
      var body = document.getElementById("notice-body").value.trim();
      apiFetch("/api/portal/notices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title, category: category, body: body })
      }).then(function (res) {
        return res.json().then(function (json) { return { ok: res.ok, json: json }; });
      }).then(function (result) {
        if (!result.ok) {
          showWorkspaceMessage(result.json.error || "Could not post notice.", "");
          return;
        }
        noticeForm.reset();
        showWorkspaceMessage("", "Workspace notice published.");
        loadNotices();
      });
    });
  }

  if (apkUploadForm) {
    apkUploadForm.addEventListener("submit", function (event) {
      event.preventDefault();
      showWorkspaceMessage("", "");
      var appId = document.getElementById("apk-app-id").value;
      var version = document.getElementById("apk-version").value.trim() || "1.0.0";
      var notes = document.getElementById("apk-notes").value.trim();
      var fileInput = document.getElementById("apk-file");
      var file = fileInput.files && fileInput.files[0];

      if (!file) {
        showWorkspaceMessage("Choose an Android .apk file to upload.", "");
        return;
      }
      if (!file.name.toLowerCase().endsWith(".apk")) {
        showWorkspaceMessage("Only .apk Android installer packages are permitted.", "");
        return;
      }
      if (file.size > 100 * 1024 * 1024) {
        showWorkspaceMessage("APK size must be under 100 MB.", "");
        return;
      }

      if (apkUploadBtn) {
        apkUploadBtn.disabled = true;
        apkUploadBtn.textContent = "Uploading APK...";
      }

      apiFetch("/api/portal/apks/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/vnd.android.package-archive",
          "X-App-Id": appId,
          "X-App-Version": version,
          "X-App-Notes": encodeURIComponent(notes),
          "X-Original-Filename": encodeURIComponent(file.name)
        },
        body: file
      }).then(function (res) {
        return res.json().then(function (json) { return { ok: res.ok, json: json }; });
      }).then(function (result) {
        if (!result.ok) {
          showWorkspaceMessage(result.json.error || "APK upload failed.", "");
          return;
        }
        apkUploadForm.reset();
        document.getElementById("apk-version").value = "1.0.0";
        showWorkspaceMessage("", (appId === "ovaai" ? "OvaAI" : "Minimids") + " APK v" + version + " published.");
        loadApks();
      }).catch(function () {
        showWorkspaceMessage("Unable to upload APK file. Please try again.", "");
      }).finally(function () {
        if (apkUploadBtn) {
          apkUploadBtn.disabled = false;
          apkUploadBtn.textContent = "Upload & publish APK";
        }
      });
    });
  }

  if (createUserForm) {
    createUserForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var displayName = document.getElementById("new-user-name").value.trim();
      var username = document.getElementById("new-user-username").value.trim();
      var role = document.getElementById("new-user-role").value;
      var password = document.getElementById("new-user-password").value;

      apiFetch("/api/portal/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: displayName,
          username: username,
          role: role,
          password: password
        })
      }).then(function (res) {
        return res.json().then(function (json) { return { ok: res.ok, json: json }; });
      }).then(function (result) {
        if (!result.ok) {
          showWorkspaceMessage(result.json.error || "Could not create user.", "");
          return;
        }
        createUserForm.reset();
        showWorkspaceMessage("", "User " + username + " added.");
        loadUsers();
      });
    });
  }
}());
