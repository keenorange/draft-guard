// DraftGuard background service worker (Manifest V3)
// 100% local storage (chrome.storage.local), zero external network calls.

const DEFAULT_SETTINGS = {
  autoSaveEnabled: true,
  cleanCopyEnabled: true,
  unlockedDomains: {},
  showToast: true,
};

const MAX_DRAFTS = 40;

async function getSettings() {
  const res = await chrome.storage.local.get({ settings: DEFAULT_SETTINGS });
  return { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
}

async function saveSettings(next) {
  const merged = { ...DEFAULT_SETTINGS, ...next };
  await chrome.storage.local.set({ settings: merged });
  return merged;
}

function extractDomain(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return "本地文件";
    return u.hostname || "未知网页";
  } catch {
    return "未知网页";
  }
}

async function upsertDraft(incoming) {
  if (!incoming || !incoming.content || !incoming.content.trim()) return null;
  const res = await chrome.storage.local.get({ drafts: [] });
  const drafts = Array.isArray(res.drafts) ? res.drafts : [];

  const idx = drafts.findIndex((d) => d.id === incoming.id);
  const now = Date.now();
  const prevPinned = idx >= 0 ? Boolean(drafts[idx].pinned) : false;

  const record = {
    id: incoming.id,
    domain: incoming.domain || extractDomain(incoming.url || ""),
    url: (incoming.url || "").slice(0, 500),
    pageTitle: (incoming.pageTitle || incoming.domain || "未命名页面").slice(0, 120),
    fieldLabel: (incoming.fieldLabel || "网页输入框").slice(0, 48),
    fieldSelector: (incoming.fieldSelector || "").slice(0, 200),
    content: incoming.content.slice(0, 50000),
    charCount: incoming.content.length,
    pinned: prevPinned,
    updatedAt: now,
  };

  if (idx >= 0) {
    drafts.splice(idx, 1);
  }
  drafts.unshift(record);

  // Keep all pinned drafts + newest unpinned up to MAX_DRAFTS
  const pinned = drafts.filter((d) => d.pinned);
  const unpinned = drafts.filter((d) => !d.pinned);
  const allowedUnpinned = Math.max(10, MAX_DRAFTS - pinned.length);
  const pruned = [...pinned, ...unpinned.slice(0, allowedUnpinned)].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  await chrome.storage.local.set({ drafts: pruned });
  return record;
}

async function updateBadgeForTab(tabId, url) {
  if (!tabId || !url) return;
  try {
    const domain = extractDomain(url);
    const [settings, data] = await Promise.all([
      getSettings(),
      chrome.storage.local.get({ drafts: [] }),
    ]);
    const isUnlocked = Boolean(settings.unlockedDomains && settings.unlockedDomains[domain]);
    const siteCount = (data.drafts || []).filter((d) => d.domain === domain).length;

    if (isUnlocked) {
      await chrome.action.setBadgeText({ tabId, text: "ON" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#C84B31" });
    } else if (siteCount > 0) {
      await chrome.action.setBadgeText({ tabId, text: String(Math.min(siteCount, 99)) });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#1C1917" });
    } else {
      await chrome.action.setBadgeText({ tabId, text: "" });
    }
  } catch {
    // Ignore tabs where badge cannot be set (e.g., chrome:// pages)
  }
}

async function toggleUnlockForTab(tab, announceInPage = false) {
  if (!tab || !tab.id || !tab.url) return false;
  const domain = extractDomain(tab.url);
  const settings = await getSettings();
  const map = { ...(settings.unlockedDomains || {}) };
  const nextState = !Boolean(map[domain]);
  if (nextState) {
    map[domain] = true;
  } else {
    delete map[domain];
  }
  const updated = await saveSettings({ ...settings, unlockedDomains: map });
  await updateBadgeForTab(tab.id, tab.url);

  try {
    await chrome.tabs.sendMessage(tab.id, {
      type: "SETTINGS_UPDATED",
      settings: updated,
      announceUnlock: announceInPage,
      unlocked: nextState,
    });
  } catch {
    // Content script may not be injected on restricted browser pages
  }
  return nextState;
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get({ settings: null });
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS, drafts: [] });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "toggle-unlock-copy") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) {
      await toggleUnlockForTab(tab, true);
    }
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateBadgeForTab(tabId, tab.url);
  } catch {
    // Ignore
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab && tab.url) {
    updateBadgeForTab(tabId, tab.url);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return;

    if (message.type === "SAVE_DRAFT") {
      const settings = await getSettings();
      if (!settings.autoSaveEnabled) {
        sendResponse({ ok: false, reason: "disabled" });
        return;
      }
      const saved = await upsertDraft(message.draft);
      if (sender.tab && sender.tab.id && sender.tab.url) {
        await updateBadgeForTab(sender.tab.id, sender.tab.url);
      }
      sendResponse({ ok: true, draft: saved });
      return;
    }

    if (message.type === "TOGGLE_UNLOCK_DOMAIN") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const unlocked = tab ? await toggleUnlockForTab(tab) : false;
      sendResponse({ ok: true, unlocked });
      return;
    }

    if (message.type === "REFRESH_ACTIVE_BADGE") {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.id && tab.url) {
        await updateBadgeForTab(tab.id, tab.url);
      }
      sendResponse({ ok: true });
      return;
    }
  })();

  return true;
});
