// DraftGuard Minimal Popup Controller

const DEFAULT_SETTINGS = {
  autoSaveEnabled: true,
  cleanCopyEnabled: true,
  unlockedDomains: {},
  showToast: true,
};

let activeTab = null;
let currentDomain = "";
let currentScope = "site";
let allDrafts = [];
let settings = { ...DEFAULT_SETTINGS };
let toastTimer = null;

const elUnlockBtn = document.getElementById("btnUnlockSite");
const elUnlockLabel = document.getElementById("unlockBtnLabel");
const elTabSite = document.getElementById("tabSite");
const elTabAll = document.getElementById("tabAll");
const elSearch = document.getElementById("searchInput");
const elClear = document.getElementById("btnClear");
const elList = document.getElementById("draftList");
const elToast = document.getElementById("toast");

function extractDomain(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return "本地文件";
    if (u.protocol === "chrome:" || u.protocol === "edge:" || u.protocol === "about:") {
      return "";
    }
    return u.hostname.replace(/^www\./, "") || "";
  } catch {
    return "";
  }
}

function rawDomain(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return "本地文件";
    return u.hostname || "";
  } catch {
    return "";
  }
}

function formatTime(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 15) return "刚刚";
  if (diff < 60) return `${diff}秒前`;
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

function toast(text) {
  elToast.textContent = text;
  elToast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elToast.classList.remove("show"), 1700);
}

function renderUnlockState(unlocked) {
  elUnlockBtn.classList.toggle("active", Boolean(unlocked));
  elUnlockLabel.textContent = unlocked ? "已解除禁止复制" : "解除禁止复制";
}

function renderList() {
  const siteDrafts = currentDomain
    ? allDrafts.filter((d) => (d.domain || "").replace(/^www\./, "") === currentDomain)
    : [];

  const base = currentScope === "site" ? siteDrafts : allDrafts;
  const kw = elSearch.value.trim().toLowerCase();
  const items = kw
    ? base.filter(
        (d) =>
          (d.content || "").toLowerCase().includes(kw) ||
          (d.domain || "").toLowerCase().includes(kw) ||
          (d.pageTitle || "").toLowerCase().includes(kw)
      )
    : base;

  elList.innerHTML = "";

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = kw
      ? `没找到「${kw}」相关草稿`
      : currentScope === "site"
      ? "当前网站还没有草稿。\n写字时会自动存在本地，刷新也不怕丢。"
      : "草稿箱还是空的。\n在任意网页写长文或评论，会自动帮你存一份。";
    elList.appendChild(empty);
    return;
  }

  for (const draft of items) {
    const card = document.createElement("article");
    card.className = `card${draft.pinned ? " pinned" : ""}`;

    const head = document.createElement("div");
    head.className = "card-head";

    const metaLeft = document.createElement("div");
    metaLeft.className = "meta-left";
    const shortDom = (draft.domain || "").replace(/^www\./, "");
    metaLeft.innerHTML = `<strong>${escapeHtml(shortDom)}</strong> · ${formatTime(draft.updatedAt)}`;

    const metaActions = document.createElement("div");
    metaActions.className = "meta-actions";

    const btnPin = document.createElement("button");
    btnPin.className = `icon-btn${draft.pinned ? " pinned" : ""}`;
    btnPin.title = draft.pinned ? "取消置顶" : "置顶草稿";
    btnPin.setAttribute("aria-label", btnPin.title);
    btnPin.innerHTML = `<svg viewBox="0 0 24 24" fill="${
      draft.pinned ? "currentColor" : "none"
    }" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
    btnPin.addEventListener("click", async () => {
      allDrafts = allDrafts.map((d) =>
        d.id === draft.id ? { ...d, pinned: !d.pinned } : d
      );
      allDrafts.sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt - a.updatedAt));
      await chrome.storage.local.set({ drafts: allDrafts });
      renderList();
    });

    const btnDel = document.createElement("button");
    btnDel.className = "icon-btn del";
    btnDel.title = "删除";
    btnDel.setAttribute("aria-label", "删除");
    btnDel.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>`;
    btnDel.addEventListener("click", async () => {
      allDrafts = allDrafts.filter((d) => d.id !== draft.id);
      await chrome.storage.local.set({ drafts: allDrafts });
      chrome.runtime.sendMessage({ type: "REFRESH_ACTIVE_BADGE" });
      renderList();
    });

    metaActions.append(btnPin, btnDel);
    head.append(metaLeft, metaActions);

    const body = document.createElement("div");
    body.className = "card-body";
    body.textContent = draft.content;
    body.addEventListener("click", () => body.classList.toggle("expanded"));

    const foot = document.createElement("div");
    foot.className = "card-foot";

    const count = document.createElement("span");
    count.className = "count";
    count.textContent = `${draft.charCount || draft.content.length} 字`;

    const btns = document.createElement("div");
    btns.className = "btns";

    const btnCopy = document.createElement("button");
    btnCopy.className = "btn";
    btnCopy.textContent = "复制";
    btnCopy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(draft.content);
      toast("已复制");
    });

    const btnRestore = document.createElement("button");
    btnRestore.className = "btn primary";
    btnRestore.textContent = "填回";
    btnRestore.addEventListener("click", async () => {
      if (!activeTab || !activeTab.id) {
        await navigator.clipboard.writeText(draft.content);
        toast("已复制，直接 Ctrl+V 粘贴");
        return;
      }
      try {
        const resp = await chrome.tabs.sendMessage(
          activeTab.id,
          {
            type: "RESTORE_DRAFT",
            content: draft.content,
            fieldSelector: draft.fieldSelector,
            fieldLabel: draft.fieldLabel,
          },
          { frameId: 0 }
        );
        if (resp && resp.ok) {
          toast("已填回输入框");
        } else {
          await navigator.clipboard.writeText(draft.content);
          toast("请先点开输入框，已帮你复制好");
        }
      } catch {
        await navigator.clipboard.writeText(draft.content);
        toast("已复制，直接 Ctrl+V 粘贴");
      }
    });

    btns.append(btnCopy, btnRestore);
    foot.append(count, btns);
    card.append(head, body, foot);
    elList.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  currentDomain = activeTab && activeTab.url ? extractDomain(activeTab.url) : "";
  const fullHost = activeTab && activeTab.url ? rawDomain(activeTab.url) : "";

  const data = await chrome.storage.local.get({
    settings: DEFAULT_SETTINGS,
    drafts: [],
  });

  settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  allDrafts = Array.isArray(data.drafts) ? data.drafts : [];

  if (fullHost && currentDomain) {
    elUnlockBtn.disabled = false;
    renderUnlockState(Boolean(settings.unlockedDomains && settings.unlockedDomains[fullHost]));
  } else {
    elUnlockBtn.disabled = true;
    renderUnlockState(false);
  }

  const hasSiteDrafts =
    currentDomain &&
    allDrafts.some((d) => (d.domain || "").replace(/^www\./, "") === currentDomain);
  if (!hasSiteDrafts && allDrafts.length > 0) {
    currentScope = "all";
    elTabSite.classList.remove("active");
    elTabAll.classList.add("active");
  }

  renderList();
}

elUnlockBtn.addEventListener("click", async () => {
  if (elUnlockBtn.disabled) return;
  const resp = await chrome.runtime.sendMessage({ type: "TOGGLE_UNLOCK_DOMAIN" });
  const unlocked = Boolean(resp && resp.unlocked);
  renderUnlockState(unlocked);
  toast(unlocked ? "已解除当前页禁止复制" : "已关闭当前页解除");
});

for (const btn of [elTabSite, elTabAll]) {
  btn.addEventListener("click", () => {
    currentScope = btn.dataset.scope;
    elTabSite.classList.toggle("active", currentScope === "site");
    elTabAll.classList.toggle("active", currentScope === "all");
    renderList();
  });
}

elSearch.addEventListener("input", renderList);

elClear.addEventListener("click", async () => {
  const before = allDrafts.length;
  allDrafts = allDrafts.filter((d) => d.pinned);
  await chrome.storage.local.set({ drafts: allDrafts });
  chrome.runtime.sendMessage({ type: "REFRESH_ACTIVE_BADGE" });
  renderList();
  toast(before > allDrafts.length ? `已清空 ${before - allDrafts.length} 条` : "没有可清空的草稿");
});

init();
