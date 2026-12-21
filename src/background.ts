// Opens the side panel and hands read requests to it through storage.session.
//
// The extension has no standing access to websites. Every way to start reading is a user action on
// the page itself (toolbar icon, context menu, keyboard shortcut), and Chrome grants such an action
// temporary access to that tab ("activeTab"), until the tab navigates elsewhere.
import type { ReadMode } from './shared/article.ts';
import { retireSmallModels } from './shared/model-storage.ts';
import type { ReadRequest } from './shared/read-request.ts';

chrome.runtime.onInstalled.addListener(({ reason }) => {
  setUp();
  void prepareModel(reason);
});
chrome.runtime.onStartup.addListener(setUp);

function setUp(): void {
  // The icon is handled below: only then does Chrome fire onClicked, which grants activeTab.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'read-page', title: 'Read page aloud', contexts: ['page'] });
    chrome.contextMenus.create({
      id: 'read-selection',
      title: 'Read selection aloud',
      contexts: ['selection'],
    });
  });
}

/** Opens the setup page if the model must be downloaded, so that the first read doesn't wait for it. */
async function prepareModel(reason: `${chrome.runtime.OnInstalledReason}`): Promise<void> {
  if (reason === 'install') await openSetup('');
  else if (reason === 'update' && (await retireSmallModels())) await openSetup('#full-model');
}

async function openSetup(hash: string): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') + hash });
}

const modeOf = (id: string | number): ReadMode => (id === 'read-selection' ? 'selection' : 'page');

chrome.action.onClicked.addListener((tab) => requestRead('page', tab));
chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => requestRead(modeOf(menuItemId), tab));
chrome.commands.onCommand.addListener((command, tab) => requestRead(modeOf(command), tab));

function requestRead(mode: ReadMode, tab: chrome.tabs.Tab | undefined): void {
  if (tab?.id === undefined) return;
  // Must be called right away: Chrome allows it only as a direct response to the user's action.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  const request: ReadRequest = { mode, tabId: tab.id, windowId: tab.windowId, time: Date.now() };
  void chrome.storage.session.set({ request });
}
