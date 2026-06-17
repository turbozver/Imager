let imagerEnabled = true;

chrome.storage.local.get(["imagerEnabled"], (data) => {
    imagerEnabled = data.imagerEnabled !== false;
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.imagerEnabled) return;
    imagerEnabled = changes.imagerEnabled.newValue !== false;
});

chrome.webNavigation.onCommitted.addListener((details) => {
    if (!imagerEnabled || details.frameId !== 0) return;

    const url = details.url;
    if (url.includes("imager.html") || url.includes("noredirect")) return;
    if (!isImageUrl(url)) return;

    const redirectUrl = chrome.runtime.getURL("imager.html") + "?src=" + encodeURIComponent(url);
    chrome.tabs.update(details.tabId, { url: redirectUrl });
});

chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "openBackgroundTab" && message.url) {
        chrome.tabs.create({
            url: message.url,
            active: false
        });
    }
});

function isImageUrl(url) {
    if (url.startsWith("blob:")) return true;

    try {
        const parsed = new URL(url);
        if (!["http:", "https:"].includes(parsed.protocol)) return false;
        return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(parsed.pathname);
    } catch (e) {
        return false;
    }
}
