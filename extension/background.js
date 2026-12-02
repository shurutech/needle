// Clicking the toolbar icon opens Spotted in a tab. If you were on a Drive folder, it is filled in.
chrome.action.onClicked.addListener((tab) => {
  const m = tab.url?.match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/);
  chrome.tabs.create({ url: chrome.runtime.getURL('app.html') + (m ? `#folder=${m[1]}` : '') });
});
