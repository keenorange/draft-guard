// DraftGuard content script (Manifest V3)
// 1. Local auto-draft saver for <textarea>, long <input>, and contenteditable editors
//    (strictly ignores passwords, OTPs, bank cards, and short search inputs).
// 2. Clean copy (strips site-injected copyright tails on normal visible text)
//    & per-site unlock of CSS user-select / frontend copy-blockers (Alt+Shift+C).

(() => {
  if (window.__DRAFT_GUARD_INIT__) return;
  window.__DRAFT_GUARD_INIT__ = true;

  const UNLOCK_STYLE_ID = "draftguard-unlock-select-style";
  const TOAST_HOST_ID = "draftguard-toast-host";
  const SENSITIVE_PATTERN =
    /pass(word)?|pwd|secret|token|otp|verify|captcha|cvv|cvc|card|credit|bank|ssn|idcard|身份证|密码|验证码|银行卡|卡号|支付/i;

  let settings = {
    autoSaveEnabled: true,
    cleanCopyEnabled: true,
    unlockedDomains: {},
    showToast: true,
  };

  let lastFocusedEditable = null;
  const saveTimers = new WeakMap();
  const lastSavedMap = new WeakMap();

  function getDomain() {
    try {
      if (location.protocol === "file:") return "本地文件";
      return location.hostname || "未知网页";
    } catch {
      return "未知网页";
    }
  }

  function isUnlockedForThisSite() {
    return Boolean(settings.unlockedDomains && settings.unlockedDomains[getDomain()]);
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  // ---- Non-intrusive Shadow DOM Toast ----
  let toastHideTimer = null;
  function showToast(text, accent = "#C84B31") {
    if (!settings.showToast || window !== window.top) return;
    if (!document.documentElement) return;
    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = TOAST_HOST_ID;
      host.style.cssText =
        "position:fixed;top:18px;right:18px;z-index:2147483647;pointer-events:none;";
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `
        <style>
          .dg-pill {
            font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
            font-size: 13px;
            font-weight: 600;
            color: #fff;
            background: #111827;
            border-radius: 999px;
            padding: 8px 14px;
            box-shadow: 0 8px 24px rgba(0,0,0,0.22);
            display: inline-flex;
            align-items: center;
            gap: 7px;
            opacity: 0;
            transform: translateY(-6px);
            transition: opacity 0.18s ease, transform 0.18s ease;
          }
          .dg-pill.show {
            opacity: 0.96;
            transform: translateY(0);
          }
          .dg-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            flex-shrink: 0;
          }
        </style>
        <div class="dg-pill" id="pill">
          <span class="dg-dot" id="dot"></span>
          <span id="msg"></span>
        </div>
      `;
      document.documentElement.appendChild(host);
    }
    const shadow = host.shadowRoot;
    const pill = shadow.getElementById("pill");
    const dot = shadow.getElementById("dot");
    const msg = shadow.getElementById("msg");
    if (!pill || !dot || !msg) return;
    dot.style.background = accent;
    msg.textContent = text;
    pill.classList.add("show");
    clearTimeout(toastHideTimer);
    toastHideTimer = setTimeout(() => {
      pill.classList.remove("show");
    }, 1800);
  }

  // ---- Editable Element Detection & Privacy Filter ----
  function isSensitiveElement(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type !== "text") return true;
    }
    const attrs = [
      el.getAttribute("autocomplete") || "",
      el.getAttribute("name") || "",
      el.getAttribute("id") || "",
      el.getAttribute("placeholder") || "",
      el.getAttribute("aria-label") || "",
    ].join(" ");
    if (SENSITIVE_PATTERN.test(attrs)) return true;
    return false;
  }

  function findEditableRoot(node) {
    let cur = node && node.nodeType === 1 ? node : node ? node.parentElement : null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const tag = cur.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") {
        return isSensitiveElement(cur) ? null : cur;
      }
      if (cur.isContentEditable) {
        // Walk up to the topmost contenteditable container
        while (cur.parentElement && cur.parentElement.isContentEditable) {
          cur = cur.parentElement;
        }
        return isSensitiveElement(cur) ? null : cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function readEditableText(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      return el.value || "";
    }
    return (el.innerText || el.textContent || "").replace(/\r\n/g, "\n");
  }

  function buildFieldMeta(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${CSS.escape(el.id)}` : "";
    const name = el.getAttribute("name");
    const placeholder = (el.getAttribute("placeholder") || "").trim();
    const aria = (el.getAttribute("aria-label") || "").trim();
    const role = (el.getAttribute("role") || "").trim();

    let selector = "";
    if (id) {
      selector = id;
    } else if (name) {
      selector = `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
    } else if (el.isContentEditable) {
      selector = aria
        ? `[contenteditable="true"][aria-label="${aria.replace(/"/g, '\\"')}"]`
        : '[contenteditable="true"]';
    } else {
      selector = tag;
    }

    const label =
      placeholder ||
      aria ||
      (name ? `字段: ${name}` : "") ||
      (el.isContentEditable ? "富文本编辑器" : tag === "textarea" ? "多行文本框" : "文本输入框");

    const keySeed = `${location.origin}${location.pathname}::${selector}::${role}::${label.slice(0, 24)}`;
    return {
      id: `dg_${simpleHash(keySeed)}`,
      selector,
      label: label.slice(0, 48),
    };
  }

  function persistEditableNow(el) {
    if (!settings.autoSaveEnabled || !el || !document.contains(el)) return;
    if (isSensitiveElement(el)) return;

    const text = readEditableText(el);
    const trimmed = text.trim();
    const minLen = el.tagName === "INPUT" ? 12 : 4;
    if (trimmed.length < minLen) return;
    if (lastSavedMap.get(el) === text) return;

    const meta = buildFieldMeta(el);
    lastSavedMap.set(el, text);

    try {
      chrome.runtime.sendMessage({
        type: "SAVE_DRAFT",
        draft: {
          id: meta.id,
          domain: getDomain(),
          url: location.href,
          pageTitle: document.title || getDomain(),
          fieldLabel: meta.label,
          fieldSelector: meta.selector,
          content: text,
        },
      });
    } catch {
      // Extension context may be invalidated after reload
    }
  }

  function scheduleSave(el) {
    if (!settings.autoSaveEnabled || !el) return;
    const prev = saveTimers.get(el);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => persistEditableNow(el), 400);
    saveTimers.set(el, timer);
  }

  document.addEventListener(
    "focusin",
    (e) => {
      const editable = findEditableRoot(e.target);
      if (editable) {
        lastFocusedEditable = editable;
      }
    },
    true
  );

  document.addEventListener(
    "input",
    (e) => {
      const editable = findEditableRoot(e.target);
      if (!editable) return;
      lastFocusedEditable = editable;
      scheduleSave(editable);
    },
    true
  );

  document.addEventListener(
    "blur",
    (e) => {
      const editable = findEditableRoot(e.target);
      if (editable) persistEditableNow(editable);
    },
    true
  );

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && lastFocusedEditable) {
      persistEditableNow(lastFocusedEditable);
    }
  });

  window.addEventListener("pagehide", () => {
    if (lastFocusedEditable) persistEditableNow(lastFocusedEditable);
  });

  // ---- Restore Draft Directly Back into Page Input ----
  function isVisibleElement(el) {
    if (!el || !document.contains(el)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 30 && rect.height >= 16;
  }

  function findRestoreTarget(selector, fieldLabel) {
    if (lastFocusedEditable && isVisibleElement(lastFocusedEditable)) {
      return lastFocusedEditable;
    }

    const active = findEditableRoot(document.activeElement);
    if (active && isVisibleElement(active)) return active;

    // 1. Try exact selector (only if visible!)
    if (selector) {
      try {
        const matches = [...document.querySelectorAll(selector)].filter(
          (el) => !isSensitiveElement(el) && isVisibleElement(el)
        );
        if (fieldLabel && matches.length > 1) {
          const byLabel = matches.find(
            (el) =>
              (el.getAttribute("placeholder") || "").trim() === fieldLabel ||
              (el.getAttribute("aria-label") || "").trim() === fieldLabel
          );
          if (byLabel) return byLabel;
        }
        if (matches.length > 0) return matches[0];
      } catch {
        // Ignore invalid selector
      }
    }

    // 2. Try matching any visible editable element by placeholder / aria-label
    const allEditables = [
      ...document.querySelectorAll(
        'textarea, input[type="text"], input:not([type]), [contenteditable="true"], [contenteditable=""]'
      ),
    ].filter((el) => !isSensitiveElement(el) && isVisibleElement(el));

    if (fieldLabel) {
      const exactLabelMatch = allEditables.find(
        (el) =>
          (el.getAttribute("placeholder") || "").trim() === fieldLabel ||
          (el.getAttribute("aria-label") || "").trim() === fieldLabel
      );
      if (exactLabelMatch) return exactLabelMatch;
    }

    // 3. Fallback: largest visible textarea / contenteditable / text input
    allEditables.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return allEditables[0] || null;
  }

  function flashTargetHighlight(target) {
    try {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      const prevOutline = target.style.outline;
      const prevOffset = target.style.outlineOffset;
      target.style.outline = "2px solid #C84B31";
      target.style.outlineOffset = "2px";
      setTimeout(() => {
        target.style.outline = prevOutline;
        target.style.outlineOffset = prevOffset;
      }, 1400);
    } catch {
      // Ignore
    }
  }

  function restoreTextIntoTarget(target, text) {
    if (!target || !text) return false;
    target.focus();

    const probe = text.trim().slice(0, 12);

    if (target.tagName === "TEXTAREA" || target.tagName === "INPUT") {
      const proto =
        target.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(target, text);
      } else {
        target.value = text;
      }
      target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
      const ok = !probe || readEditableText(target).includes(probe);
      if (ok) {
        lastFocusedEditable = target;
        lastSavedMap.set(target, text);
        flashTargetHighlight(target);
      }
      return ok;
    }

    if (target.isContentEditable) {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(target);
      sel.removeAllRanges();
      sel.addRange(range);

      // Method 1: execCommand insertText (widely supported)
      try {
        document.execCommand("insertText", false, text);
      } catch {
        // Ignore
      }

      // Method 2: synthetic ClipboardEvent paste (Draft.js / Zhihu / Slate / TipTap)
      if (probe && !readEditableText(target).includes(probe)) {
        try {
          const dt = new DataTransfer();
          dt.setData("text/plain", text);
          const pasteEvt = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          target.dispatchEvent(pasteEvt);
        } catch {
          // Ignore
        }
      }

      // Method 3: direct fallback
      if (probe && !readEditableText(target).includes(probe)) {
        target.innerText = text;
        target.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })
        );
      }

      const ok = !probe || readEditableText(target).includes(probe);
      if (ok) {
        lastFocusedEditable = target;
        lastSavedMap.set(target, text);
        flashTargetHighlight(target);
      }
      return ok;
    }

    return false;
  }

  // ---- Unlock Select & Clean Copy (Zero Copyright Tails) ----
  function applyUnlockStyles(enabled) {
    const existing = document.getElementById(UNLOCK_STYLE_ID);
    if (enabled) {
      if (!existing && document.documentElement) {
        const style = document.createElement("style");
        style.id = UNLOCK_STYLE_ID;
        style.textContent = `
          html, body, body * {
            -webkit-user-select: text !important;
            -moz-user-select: text !important;
            -ms-user-select: text !important;
            user-select: text !important;
            -webkit-touch-callout: default !important;
          }
        `;
        document.documentElement.appendChild(style);
      }
      // Clear common inline blockers if body already exists
      if (document.body) {
        document.body.onselectstart = null;
        document.body.oncopy = null;
        document.body.oncontextmenu = null;
      }
      document.onselectstart = null;
      document.oncopy = null;
      document.oncontextmenu = null;
    } else if (existing) {
      existing.remove();
    }
  }

  // Capture-phase event handlers for unlocking selection/contextmenu when site is unlocked
  const UNLOCK_EVENTS = ["selectstart", "contextmenu", "dragstart"];
  for (const evtName of UNLOCK_EVENTS) {
    document.addEventListener(
      evtName,
      (e) => {
        if (isUnlockedForThisSite()) {
          e.stopImmediatePropagation();
        }
      },
      true
    );
  }

  // Capture-phase copy handler:
  // - Strips site-injected copyright tails when Clean Copy is ON (for non-editable page selections).
  // - Also unblocks site copy prevention when Unlock is ON for this site.
  document.addEventListener(
    "copy",
    (e) => {
      const unlocked = isUnlockedForThisSite();
      const cleanCopy = Boolean(settings.cleanCopyEnabled);
      if (!unlocked && !cleanCopy) return;

      const sel = window.getSelection();
      const selectedText = sel ? sel.toString() : "";

      // Don't hijack copy inside editable editors unless the site was explicitly unlocked
      const insideEditable = Boolean(sel && sel.anchorNode && findEditableRoot(sel.anchorNode));
      if (insideEditable && !unlocked) return;

      if (selectedText && selectedText.length > 0) {
        if (cleanCopy && e.clipboardData) {
          // Clean zero-width chars some sites inject while preserving real newlines
          const cleaned = selectedText.replace(/[\u200B-\u200D\uFEFF]/g, "");
          e.clipboardData.setData("text/plain", cleaned);
          e.preventDefault();
          e.stopImmediatePropagation();
          showToast(`已干净复制 ${cleaned.length} 字`, "#C84B31");
        } else if (unlocked) {
          e.stopImmediatePropagation();
        }
      } else if (unlocked) {
        e.stopImmediatePropagation();
      }
    },
    true
  );

  // Sync settings from storage on load & live updates
  async function syncSettings() {
    try {
      const res = await chrome.storage.local.get({ settings });
      if (res.settings) {
        settings = { ...settings, ...res.settings };
      }
      applyUnlockStyles(isUnlockedForThisSite());
    } catch {
      // Ignore
    }
  }

  syncSettings();

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      applyUnlockStyles(isUnlockedForThisSite());
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings && changes.settings.newValue) {
      settings = { ...settings, ...changes.settings.newValue };
      applyUnlockStyles(isUnlockedForThisSite());
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === "SETTINGS_UPDATED") {
      if (msg.settings) {
        settings = { ...settings, ...msg.settings };
      }
      applyUnlockStyles(isUnlockedForThisSite());
      if (msg.announceUnlock) {
        showToast(
          msg.unlocked ? "已解除当前页禁止复制" : "已关闭当前页解除",
          msg.unlocked ? "#C84B31" : "#78716C"
        );
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "RESTORE_DRAFT") {
      const target = findRestoreTarget(msg.fieldSelector, msg.fieldLabel);
      const ok = restoreTextIntoTarget(target, msg.content || "");
      sendResponse({ ok, hasTarget: Boolean(target) });
      return;
    }
  });
})();
