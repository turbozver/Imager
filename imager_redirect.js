function checkIfImagePage() {
    if (!document.body) return;

    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has("noredirect")) return;

    const bodyChildren = document.body.children;
    if (bodyChildren.length !== 1 || bodyChildren[0].tagName !== "IMG") return;

    const img = bodyChildren[0];
    const src = img.src || img.currentSrc;
    if (!src) return;

    const redirectUrl = chrome.runtime.getURL("imager.html") + "?src=" + encodeURIComponent(src);
    window.location.assign(redirectUrl);
}

document.addEventListener("DOMContentLoaded", () => {
    chrome.storage.local.get(["imagerEnabled"], ({ imagerEnabled }) => {
        if (imagerEnabled === false) return;
        checkIfImagePage();
    });
});
