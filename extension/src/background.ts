/**
 * Background part: notices when a tab shows a PDF and puts a "PDF" mark on the toolbar button. It keeps only
 * the address of the PDF for that tab, on this computer, and sends nothing anywhere. Clicking the button opens
 * the "Add to library" window.
 */
import { findOpenPdf, isPdfResponse, tabKey, type ArticleMeta, type FoundPdf } from "./shared";
import { readCitationMeta, showPrompt } from "./page-scripts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;
const store = api.storage.session ?? api.storage.local;

api.webRequest.onHeadersReceived.addListener(
  (d: { tabId: number; url: string; type: string; responseHeaders?: { name: string; value?: string }[] }) => {
    if (d.tabId < 0) return;
    if (isPdfResponse(d.responseHeaders, d.url)) void remember(d.tabId, d.url);
    else if (d.type === "main_frame") void forget(d.tabId);
  },
  { urls: ["<all_urls>"], types: ["main_frame", "sub_frame", "object"] },
  ["responseHeaders"],
);

async function remember(tabId: number, url: string) {
  let pageUrl = "";
  let title = "";
  try {
    const tab = await api.tabs.get(tabId);
    pageUrl = tab.url && tab.url !== url ? tab.url : "";
    title = tab.title ?? "";
  } catch { /* the tab is gone */ }
  const found: FoundPdf = { url, pageUrl, title, at: Date.now() };
  await store.set({ [tabKey(tabId)]: found });
  await mark(tabId);
}

async function mark(tabId: number) {
  try {
    await api.action.setBadgeText({ tabId, text: "PDF" });
    await api.action.setBadgeBackgroundColor({ tabId, color: "#2563eb" });
  } catch { /* the tab is gone */ }
}

// The browser clears a tab's button mark when the page finishes loading; put it back while the PDF is still there.
api.tabs.onUpdated.addListener(async (tabId: number, info: { status?: string }) => {
  if (info.status !== "complete" && info.status !== "loading") return;
  if (!(await store.get(tabKey(tabId)))[tabKey(tabId)]) return;
  await mark(tabId);
  // The PDF viewer finishes a moment later and can clear the mark again.
  if (info.status === "complete") setTimeout(() => void mark(tabId), 1000);
});

async function forget(tabId: number) {
  await store.remove(tabKey(tabId));
  try { await api.action.setBadgeText({ tabId, text: "" }); } catch { /* the tab is gone */ }
}

// An article page (its citation tags name a paper): note its details, find out whether a free PDF exists, and offer to add it.
const asked = new Map<number, string>();
api.tabs.onUpdated.addListener(async (tabId: number, info: { status?: string }, tab: { url?: string }) => {
  if (info.status !== "complete" || !tab.url || !/^https?:/i.test(tab.url) || asked.get(tabId) === tab.url) return;
  asked.set(tabId, tab.url);
  if ((await store.get(tabKey(tabId)))[tabKey(tabId)]) return; // a PDF itself
  let meta: ArticleMeta | null = null;
  try { meta = (await api.scripting.executeScript({ target: { tabId }, func: readCitationMeta }))?.[0]?.result ?? null; } catch { return; }
  if (!meta) return;
  const url = meta.pdfUrl || (meta.doi ? (await findOpenPdf(meta.doi)) ?? "" : "");
  const found: FoundPdf = { url, meta, pageUrl: tab.url, title: meta.title, at: Date.now() };
  await store.set({ [tabKey(tabId)]: found });
  if (!url) return;
  await mark(tabId);
  try { await api.scripting.executeScript({ target: { tabId }, func: showPrompt, args: [meta.title] }); } catch { /* the page does not allow it */ }
});
api.tabs.onRemoved.addListener((tabId: number) => void asked.delete(tabId));

async function openAddWindow(tab: { id?: number; url?: string; title?: string }) {
  const id = tab.id ?? -1;
  const got = (await store.get(tabKey(id)))[tabKey(id)] as FoundPdf | undefined;
  const q = new URLSearchParams({ tab: String(id) });
  // A direct PDF is the tab's own address; a PDF inside a page was noted when it loaded.
  const direct = tab.url && /\.pdf($|[?#])/i.test(tab.url) ? tab.url : "";
  const url = got?.url ?? direct;
  if (url) q.set("url", url);
  const pageUrl = got?.pageUrl ?? (url && tab.url !== url ? tab.url ?? "" : "");
  if (pageUrl) q.set("page", pageUrl);
  else if (tab.url && !url) q.set("page", tab.url);
  q.set("title", got?.title || tab.title || "");
  await api.windows.create({ url: api.runtime.getURL(`add.html?${q}`), type: "popup", width: 520, height: 760 });
}
api.runtime.onMessage.addListener((msg: { type?: string }, sender: { tab?: { id?: number; url?: string; title?: string } }) => {
  if (msg?.type === "wingfold:add" && sender.tab) void openAddWindow(sender.tab);
});

api.tabs.onRemoved.addListener((tabId: number) => void store.remove(tabKey(tabId)));

api.action.onClicked.addListener((tab: { id?: number; url?: string; title?: string }) => openAddWindow(tab));
