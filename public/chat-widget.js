/*
 * Legalright CRM - "Chat with us on WhatsApp" website button.
 *
 * Paste before </body>:
 *   <script src="https://crm.lglright.com/chat-widget.js"
 *           data-phone="919074511603"
 *           data-text="Hi, I'd like to know more"
 *           data-label="Chat with us"
 *           data-greeting="Hi! How can we help you?"
 *           data-position="right" data-color="#25D366" async></script>
 *
 * No cookies, no tracking, no data sent anywhere: a click just opens
 * WhatsApp (wa.me) with the message typed in.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || window.__lrcrmChatWidget) return;
  window.__lrcrmChatWidget = true;

  var data = script.dataset || {};
  var phone = String(data.phone || "").replace(/\D/g, "");
  if (phone.length < 8 || phone.length > 15) return;
  var text = String(data.text || "").slice(0, 500);
  var label = String(data.label || "").slice(0, 40);
  var greeting = String(data.greeting || "").slice(0, 160);
  var left = data.position === "left";
  var color = /^#[0-9a-fA-F]{6}$/.test(data.color || "") ? data.color : "#25D366";
  var href = "https://wa.me/" + phone + (text ? "?text=" + encodeURIComponent(text) : "");

  var ICON =
    '<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" fill="#fff">' +
    '<path d="M16.04 3C8.86 3 3.03 8.82 3.03 16c0 2.29.6 4.52 1.74 6.49L3 29l6.68-1.75A12.95 12.95 0 0 0 16.04 29C23.2 29 29 23.18 29 16S23.2 3 16.04 3Zm0 23.73c-1.98 0-3.92-.53-5.61-1.53l-.4-.24-3.96 1.04 1.06-3.86-.26-.4A10.7 10.7 0 0 1 5.3 16c0-5.92 4.82-10.74 10.75-10.74S26.78 10.08 26.78 16s-4.82 10.73-10.74 10.73Zm5.89-8.04c-.32-.16-1.91-.94-2.2-1.05-.3-.11-.51-.16-.73.16-.21.32-.83 1.05-1.02 1.27-.19.21-.38.24-.7.08-.32-.16-1.36-.5-2.59-1.6-.96-.85-1.6-1.9-1.79-2.22-.19-.32-.02-.5.14-.65.14-.14.32-.38.48-.56.16-.19.21-.32.32-.54.11-.21.05-.4-.03-.56-.08-.16-.73-1.75-1-2.4-.26-.63-.53-.54-.73-.55h-.62c-.21 0-.56.08-.86.4-.3.32-1.13 1.1-1.13 2.69s1.16 3.12 1.32 3.33c.16.21 2.28 3.48 5.52 4.88.77.33 1.37.53 1.84.68.77.25 1.48.21 2.03.13.62-.09 1.91-.78 2.18-1.53.27-.75.27-1.4.19-1.53-.08-.13-.29-.21-.62-.37Z"/>' +
    "</svg>";

  var host = document.createElement("div");
  host.setAttribute("data-lrcrm-chat", "");
  var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
  var side = left ? "left:20px;" : "right:20px;";

  var style = document.createElement("style");
  style.textContent =
    ".wrap{position:fixed;bottom:20px;" + side + "z-index:2147483000;display:flex;flex-direction:column;align-items:" +
    (left ? "flex-start" : "flex-end") +
    ";gap:10px;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif}" +
    ".btn{display:flex;align-items:center;gap:10px;background:" + color +
    ";color:#fff;text-decoration:none;border-radius:999px;padding:14px;box-shadow:0 6px 20px rgba(0,0,0,.25);" +
    "font-size:15px;font-weight:600;line-height:1;transition:transform .15s}" +
    ".btn:hover{transform:scale(1.05)}.btn.lbl{padding:12px 18px 12px 14px}" +
    ".bubble{max-width:240px;background:#fff;color:#111;border-radius:14px;padding:12px 30px 12px 14px;" +
    "font-size:14px;line-height:1.4;box-shadow:0 6px 20px rgba(0,0,0,.18);position:relative;cursor:pointer}" +
    ".x{position:absolute;top:4px;right:6px;border:0;background:none;color:#888;font-size:16px;cursor:pointer;padding:2px 4px}" +
    "@media print{.wrap{display:none}}";
  root.appendChild(style);

  var wrap = document.createElement("div");
  wrap.className = "wrap";

  var a = document.createElement("a");
  a.className = "btn" + (label ? " lbl" : "");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.setAttribute("aria-label", label || "Chat on WhatsApp");
  a.innerHTML = ICON;
  if (label) {
    var span = document.createElement("span");
    span.textContent = label;
    a.appendChild(span);
  }

  if (greeting) {
    var bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = greeting;
    bubble.style.display = "none";
    var x = document.createElement("button");
    x.className = "x";
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.textContent = "×";
    x.addEventListener("click", function (e) {
      e.stopPropagation();
      bubble.style.display = "none";
    });
    bubble.appendChild(x);
    bubble.addEventListener("click", function () {
      window.open(href, "_blank", "noopener");
    });
    wrap.appendChild(bubble);
    setTimeout(function () {
      bubble.style.display = "block";
    }, 3000);
  }

  wrap.appendChild(a);
  root.appendChild(wrap);

  // Sit above bars fixed to the bottom of the page (cookie banners,
  // sticky footers) so the button never hides their buttons.
  function bottomBarTop() {
    if (!document.elementsFromPoint) return null;
    var x = left ? 40 : window.innerWidth - 40;
    var y = window.innerHeight - 30;
    var stack = document.elementsFromPoint(x, y);
    for (var i = 0; i < stack.length; i++) {
      var el = stack[i];
      if (el === host || el === document.body || el === document.documentElement) continue;
      for (var node = el; node && node !== document.body; node = node.parentElement) {
        var pos = window.getComputedStyle(node).position;
        if (pos === "fixed" || pos === "sticky") {
          var top = node.getBoundingClientRect().top;
          return top > window.innerHeight * 0.5 ? top : null;
        }
      }
    }
    return null;
  }

  function adjust() {
    var top = bottomBarTop();
    var bottom = top === null ? 20 : Math.round(window.innerHeight - top + 12);
    wrap.style.bottom = bottom + "px";
  }

  function mount() {
    document.body.appendChild(host);
    adjust();
    setInterval(adjust, 1500);
    window.addEventListener("resize", adjust);
  }
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);
})();
