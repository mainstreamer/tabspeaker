// Opens the side panel and hands read requests to it through storage.session.
//
// The extension has no standing access to websites. Every way to start reading is a user action
// on the page itself (toolbar icon, context menu, keyboard shortcut), and Chrome grants such an
// action temporary access to that tab ("activeTab"), until the tab navigates elsewhere.

function setup() {
  // The toolbar icon is handled below (it must fire action.onClicked to grant activeTab).
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'read-page', title: 'Read page aloud', contexts: ['page'] });
    chrome.contextMenus.create({ id: 'read-selection', title: 'Read selection aloud', contexts: ['selection'] });
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  setup();
  // First install: open the setup page, which downloads and tests the voice model,
  // so the first read doesn't wait for a 300 MB download.
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });
});
chrome.runtime.onStartup.addListener(setup);

function request(mode, tab) {
  if (!tab || tab.id == null) return;
  // sidePanel.open must be called synchronously inside the user gesture.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  chrome.storage.session.set({
    request: { mode, tabId: tab.id, windowId: tab.windowId, t: Date.now() },
  });
}

// Toolbar icon: open the panel and read this page.
chrome.action.onClicked.addListener((tab) => request('page', tab));

chrome.contextMenus.onClicked.addListener((info, tab) => {
  request(info.menuItemId === 'read-selection' ? 'selection' : 'page', tab);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'read-page') request('page', tab);
  if (command === 'read-selection') request('selection', tab);
});
