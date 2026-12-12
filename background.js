/* Page Brief: the toolbar button opens the side panel, and activeTab lets the panel read the page you are on. */
'use strict';
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e) => console.warn('Page Brief: could not set the panel behavior', e));
});
