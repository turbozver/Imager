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

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    if (message?.type !== "openClipboardImage") return;

    openClipboardImage(message)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
});

async function openClipboardImage(message) {
    const dataUrl = String(message.dataUrl || "");
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(dataUrl)) {
        throw new Error("Unsupported clipboard image");
    }

    const response = await fetch(dataUrl);
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new Error("Clipboard content is not an image");

    const id = crypto.randomUUID();
    const db = await openTransferDatabase();
    await cleanExpiredTransfers(db);
    await putTransfer(db, {
        id,
        blob,
        name: sanitizeClipboardName(message.name, blob.type),
        createdAt: Date.now()
    });
    db.close();

    await createTab(chrome.runtime.getURL(`imager.html?clipboard=${encodeURIComponent(id)}`));
}

function openTransferDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("imager-transfers", 1);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains("images")) {
                request.result.createObjectStore("images", { keyPath: "id" });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Unable to open image storage"));
    });
}

function putTransfer(db, transfer) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction("images", "readwrite");
        transaction.objectStore("images").put(transfer);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error("Unable to store image"));
    });
}

function cleanExpiredTransfers(db) {
    return new Promise((resolve, reject) => {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const transaction = db.transaction("images", "readwrite");
        const request = transaction.objectStore("images").openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            if (Number(cursor.value?.createdAt || 0) < cutoff) cursor.delete();
            cursor.continue();
        };
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error("Unable to clean image storage"));
    });
}

function createTab(url) {
    return new Promise((resolve, reject) => {
        chrome.tabs.create({ url }, (tab) => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }
            resolve(tab);
        });
    });
}

function sanitizeClipboardName(value, mimeType) {
    const name = String(value || "").trim();
    if (name) return name;
    const extension = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "png";
    return `clipboard-${Date.now()}.${extension}`;
}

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
