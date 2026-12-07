"use strict";
(function () {
  var SITE_ORIGIN = "https://silabs.com.ng";
  var nav = document.getElementById("primary-nav");
  var toggle = document.querySelector(".menu-toggle");
  if (nav && toggle) {
    function closeMenu() {
      nav.classList.remove("is-open");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "Open navigation");
    }
    toggle.addEventListener("click", function () {
      var open = toggle.getAttribute("aria-expanded") === "true";
      if (open) { closeMenu(); return; }
      nav.classList.add("is-open");
      toggle.setAttribute("aria-expanded", "true");
      toggle.setAttribute("aria-label", "Close navigation");
    });
    nav.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", closeMenu);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { closeMenu(); }
    });
    document.addEventListener("click", function (event) {
      if (!nav.contains(event.target) && !toggle.contains(event.target)) {
        closeMenu();
      }
    });
  }

  var year = document.getElementById("copyright-year");
  if (year) { year.textContent = String(new Date().getFullYear()); }

  function detectDevice() {
    var width = window.innerWidth || 1200;
    if (width <= 760) { return "Mobile"; }
    if (width <= 1100) { return "Tablet"; }
    return "Desktop";
  }

  function getReferrerHost() {
    try {
      if (!document.referrer) { return "Direct"; }
      var host = new URL(document.referrer).hostname;
      return host || "Direct";
    } catch (_err) {
      return "Direct";
    }
  }

  function trackEvent(type, label) {
    try {
      var payload = JSON.stringify({
        type: type,
        label: label || "",
        path: (window.location && window.location.pathname) || "/",
        referrer: getReferrerHost(),
        device: detectDevice()
      });
      if (window.navigator && typeof window.navigator.sendBeacon === "function") {
        var blob = new Blob([payload], { type: "application/json" });
        if (window.navigator.sendBeacon("/portal/track.php", blob)) { return; }
      }
      if (typeof window.fetch === "function") {
        window.fetch("/portal/track.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true
        }).catch(function () {});
      }
    } catch (_err) {}
  }

  if (typeof window.fetch === "function" || (window.navigator && typeof window.navigator.sendBeacon === "function")) {
    trackEvent("page_view", (window.location && window.location.pathname) || "/");
  }

  var form = document.getElementById("enquiry-form");
  var feedback = document.getElementById("form-feedback");
  var serviceSelect = document.getElementById("service");
  document.querySelectorAll("a[data-enquiry-service]").forEach(function (link) {
    link.addEventListener("click", function () {
      if (!serviceSelect) { return; }
      var selected = link.getAttribute("data-enquiry-service");
      var exists = Array.prototype.some.call(serviceSelect.options, function (option) {
        return option.value === selected;
      });
      if (exists) { serviceSelect.value = selected; }
    });
  });

  if (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!form.reportValidity()) { return; }

      var name = document.getElementById("full-name").value.trim();
      var email = document.getElementById("email").value.trim();
      var service = serviceSelect.value;
      var stage = document.getElementById("stage").value || "Not specified";
      var budget = document.getElementById("budget").value || "Not specified";
      var message = document.getElementById("message").value.trim();
      if (!name || !message || !service) { return; }

      var body = "Hello Silabs And Co Technologies Ltd,\n\n" +
        "Name: " + name + "\n" +
        "Email: " + (email || "Not provided") + "\n" +
        "Service: " + service + "\n" +
        "Project stage: " + stage + "\n" +
        "Budget range: " + budget + "\n\n" +
        "Project needs:\n" + message;

      var channel = event.submitter && event.submitter.dataset.channel === "email" ? "email" : "whatsapp";
      trackEvent(channel === "email" ? "enquiry_email" : "enquiry_whatsapp", service);
      if (channel === "email") {
        var subject = "Project enquiry: " + service;
        if (feedback) { feedback.textContent = "Your email app should open with a draft. Review it and press Send there. Nothing has been sent yet."; }
        window.location.href = "mailto:silabtechnologies@gmail.com?subject=" +
          encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
      } else {
        if (feedback) { feedback.textContent = "WhatsApp should open with a prepared message. Press Send in WhatsApp to complete the enquiry. Nothing has been sent yet."; }
        window.location.href = "https://wa.me/2349039930006?text=" + encodeURIComponent(body);
      }
    });
  }

  document.querySelectorAll(".product-link, .partner-body a").forEach(function (link) {
    link.addEventListener("click", function () {
      var card = link.closest("article");
      var heading = card ? card.querySelector("h3") : null;
      trackEvent("product_click", heading ? heading.textContent.trim() : link.textContent.trim());
    });
  });

  function copyShareLink(url) {
    if (window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText) {
      return window.navigator.clipboard.writeText(url);
    }
    return new Promise(function (resolve, reject) {
      try {
        var input = document.createElement("textarea");
        input.value = url;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        var copied = document.execCommand("copy");
        document.body.removeChild(input);
        if (copied) { resolve(); } else { reject(new Error("Copy failed")); }
      } catch (err) {
        reject(err);
      }
    });
  }

  document.querySelectorAll(".director-share-btn").forEach(function (button) {
    var label = button.querySelector("span");
    var defaultText = label ? label.textContent : "Share";
    var resetTimer;

    function markCopied() {
      button.classList.add("is-copied");
      if (label) { label.textContent = "Link copied"; }
      window.clearTimeout(resetTimer);
      resetTimer = window.setTimeout(function () {
        button.classList.remove("is-copied");
        if (label) { label.textContent = defaultText; }
      }, 2500);
    }

    button.addEventListener("click", function () {
      var targetId = button.getAttribute("data-share-id") || "directors";
      var name = button.getAttribute("data-share-name") || "Silabs Leadership";
      var role = button.getAttribute("data-share-role") || "Board of Directors";
      var shareUrl = SITE_ORIGIN + "/#" + targetId;
      var title = name + " — " + role + " | Silabs And Co Technologies Ltd";

      trackEvent("director_share", name);

      if (window.navigator && typeof window.navigator.share === "function") {
        window.navigator.share({
          title: title,
          text: name + " (" + role + ") at Silabs And Co Technologies Ltd",
          url: shareUrl
        }).catch(function (err) {
          if (err && err.name === "AbortError") { return; }
          copyShareLink(shareUrl).then(markCopied).catch(function () {});
        });
        return;
      }

      copyShareLink(shareUrl).then(markCopied).catch(function () {});
    });
  });

  function formatApkSize(bytes) {
    var num = Number(bytes || 0);
    if (num >= 1048576) { return (num / 1048576).toFixed(2) + " MB"; }
    if (num >= 1024) { return (num / 1024).toFixed(1) + " KB"; }
    return num + " B";
  }

  if (typeof window.fetch === "function" && document.querySelector("[data-apk-app]")) {
    window.fetch("/portal/apks.php", { cache: "no-store" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !data.apps) { return; }
        document.querySelectorAll("[data-apk-app]").forEach(function (card) {
          var appId = card.getAttribute("data-apk-app");
          var info = data.apps[appId];
          if (!info || !info.downloadUrl) { return; }

          var statusEl = card.querySelector("[data-apk-status]");
          if (statusEl) {
            statusEl.textContent = "Android APK ready";
            statusEl.classList.add("status-live");
          }

          var metaEl = card.querySelector("[data-apk-meta]");
          if (metaEl) {
            var metaParts = ["v" + (info.version || "1.0.0"), formatApkSize(info.sizeBytes)];
            if (info.notes) { metaParts.push(info.notes); }
            metaEl.textContent = metaParts.join(" · ");
          }

          var linkEl = card.querySelector("[data-apk-link]");
          if (linkEl) {
            linkEl.setAttribute("href", info.downloadUrl);
            if (info.downloadFilename) {
              linkEl.setAttribute("download", info.downloadFilename);
            }
            linkEl.removeAttribute("data-enquiry-service");
            linkEl.textContent = "Download APK (v" + (info.version || "1.0.0") + ") ↓";
          }
        });
      })
      .catch(function () {});
  }
}());
