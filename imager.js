const img = document.getElementById("img");
const drawCanvas = document.getElementById("drawLayer");
const cropCanvas = document.getElementById("cropLayer");

const DEFAULT_DRAW_BINDING = { type: "mouse", button: 1, ctrl: false, shift: false, alt: false, meta: false };
const DEFAULT_ERASE_BINDING = { type: "mouse", button: 2, ctrl: false, shift: false, alt: false, meta: false };
const DEFAULT_PAN_BINDING = { type: "mouse", button: 0, ctrl: false, shift: false, alt: false, meta: false };
const DEFAULT_SHORTCUT_BINDINGS = {
    imagerShortcutRotateLeft: { type: "key", code: "KeyQ", key: "q", ctrl: false, shift: false, alt: false, meta: false },
    imagerShortcutRotateRight: { type: "key", code: "KeyE", key: "e", ctrl: false, shift: false, alt: false, meta: false },
    imagerShortcutFlipHorizontal: { type: "key", code: "KeyH", key: "h", ctrl: false, shift: false, alt: false, meta: false },
    imagerShortcutFlipVertical: { type: "key", code: "KeyV", key: "v", ctrl: false, shift: false, alt: false, meta: false },
    imagerShortcutCopyOriginal: { type: "key", code: "KeyC", key: "c", ctrl: true, shift: false, alt: false, meta: false },
    imagerShortcutSaveOriginal: { type: "key", code: "KeyS", key: "s", ctrl: true, shift: false, alt: false, meta: false },
    imagerShortcutUndo: { type: "key", code: "KeyZ", key: "z", ctrl: true, shift: false, alt: false, meta: false },
    imagerShortcutRedo: { type: "key", code: "KeyZ", key: "z", ctrl: true, shift: true, alt: false, meta: false },
    imagerShortcutRedoAlt: { type: "key", code: "KeyY", key: "y", ctrl: true, shift: false, alt: false, meta: false },
    imagerShortcutOpenNewTab: null,
    imagerShortcutCopyEdited: null,
    imagerShortcutSaveEdited: null,
    imagerShortcutCopyLink: null,
    imagerShortcutClearDrawing: null
};
let showDrawControls = false;
let inputMode = "bindings";
let drawBinding = { ...DEFAULT_DRAW_BINDING };
let eraseBinding = { ...DEFAULT_ERASE_BINDING };
let panBinding = { ...DEFAULT_PAN_BINDING };
let shortcutBindings = { ...DEFAULT_SHORTCUT_BINDINGS };
const activeKeyCodes = new Set();
let activeDrawTool = null;
let drawControlsEl = null;
const DRAW_HISTORY_LIMIT = 50;
let drawUndoStack = [];
let drawRedoStack = [];

let originalImageBlob;
let imageFileName = "image";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type == "setting_changed") {
        const { name, value } = message;

        if (name === "imagerDrawColor")
            drawColor = value;
        else if (name === "imagerDrawSize")
            drawSize = clampDrawSize(value);
        else if (name === "imagerShowDrawControls")
            showDrawControls = !!value;
        else if (name === "imagerInputMode") {
            inputMode = value || "bindings";
        }
        else if (name === "imagerDrawBinding")
            drawBinding = normalizeBinding(value, DEFAULT_DRAW_BINDING);
        else if (name === "imagerEraseBinding")
            eraseBinding = normalizeBinding(value, DEFAULT_ERASE_BINDING);
        else if (name === "imagerPanBinding")
            panBinding = normalizeBinding(value, DEFAULT_PAN_BINDING);
        else if (name in DEFAULT_SHORTCUT_BINDINGS)
            shortcutBindings[name] = normalizeBinding(value, DEFAULT_SHORTCUT_BINDINGS[name]);

        if (!showDrawControls && inputMode === "toolbar") {
            inputMode = "bindings";
        }

        updateDrawControls();
    }
});

async function loadImage(url) {
    const response = await fetch(url, { credentials: "omit" });
    const blob = await response.blob();
    originalImageBlob = blob;
    
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        imageFileName = pathname.split('/').pop() || 'image';
    } catch (e) {}
    
    return URL.createObjectURL(blob);
}

async function loadClipboardImage(id) {
    const db = await openTransferDatabase();
    const transfer = await getTransfer(db, id);
    db.close();
    if (!transfer?.blob) throw new Error("Clipboard image is no longer available");
    originalImageBlob = transfer.blob;
    imageFileName = transfer.name || "clipboard-image.png";
    return URL.createObjectURL(transfer.blob);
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

function getTransfer(db, id) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction("images", "readonly");
        const request = transaction.objectStore("images").get(id);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Unable to load clipboard image"));
    });
}

const params = new URLSearchParams(location.search);
const src = params.get("src") || "";
const clipboardId = params.get("clipboard") || "";

const initialImage = clipboardId ? loadClipboardImage(clipboardId) : loadImage(src);

initialImage.then(localUrl => {
    img.src = localUrl;
    img.addEventListener("load", () => {
        if (img.naturalWidth > window.innerWidth || img.naturalHeight > window.innerHeight) {
            fitToScreen();
        }
        else {
            offsetX = (window.innerWidth - img.naturalWidth) / 2;
            offsetY = (window.innerHeight - img.naturalHeight) / 2;
        }

        updateTransform();

        drawCanvas.width = cropCanvas.width = img.naturalWidth + 4;
        drawCanvas.height = cropCanvas.height = img.naturalHeight + 4;
        resetDrawHistory();

        cropRect = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }
        drawCropOverlay();
    });
}).catch((error) => {
    console.error(error);
    document.title = `Imager - ${error.message}`;
});

img.draggable = false;

let scale = 1;
let rotation = 0;
let offsetX = 0;
let offsetY = 0;
let flipX = 1;
let flipY = 1;

function updateTransform() {
    img.style.transform =
        `translate(${offsetX}px, ${offsetY}px) ` +
        `scale(${scale * flipX}, ${scale * flipY}) ` +
        `rotate(${rotation}deg)`;

    drawCanvas.style.transform = cropCanvas.style.transform =
        `translate(${offsetX - 2}px, ${offsetY - 2}px) ` +
        `scale(${scale * flipX}, ${scale * flipY}) ` +
        `rotate(${rotation}deg)`;
}

function fitToScreen() {
    const rect = getFitRect();
    scale = getFitScale(rect);
    centerRectInViewport(rect);
}

function getFitScale(rect = getFitRect()) {
    const bounds = getRotatedBounds(rect.w, rect.h);
    return Math.min(window.innerWidth / bounds.width, window.innerHeight / bounds.height);
}

function getFitRect() {
    if (!cropRect || !img.naturalWidth || !img.naturalHeight) {
        return { x: 0, y: 0, w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
    }

    return getNormalizedCropRect();
}

function centerRectInViewport(rect) {
    const imageCenterX = img.naturalWidth / 2;
    const imageCenterY = img.naturalHeight / 2;
    const rectCenterX = rect.x + rect.w / 2;
    const rectCenterY = rect.y + rect.h / 2;
    const dx = rectCenterX - imageCenterX;
    const dy = rectCenterY - imageCenterY;
    const angle = normalizedRotationRadians();
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rotatedX = dx * cos - dy * sin;
    const rotatedY = dx * sin + dy * cos;

    offsetX = window.innerWidth / 2 - imageCenterX - rotatedX * scale * flipX;
    offsetY = window.innerHeight / 2 - imageCenterY - rotatedY * scale * flipY;
}

function getRotatedBounds(width, height) {
    const angle = normalizedRotationRadians();
    const cos = Math.abs(Math.cos(angle));
    const sin = Math.abs(Math.sin(angle));

    return {
        width: width * cos + height * sin,
        height: width * sin + height * cos
    };
}

function normalizedRotationRadians() {
    const normalized = ((rotation % 360) + 360) % 360;
    return normalized * Math.PI / 180;
}

window.addEventListener("wheel", e => {
    e.preventDefault();
    if (e.ctrlKey) {
        offsetY -= e.deltaY;
    } else if (e.shiftKey) {
        offsetX -= e.deltaY;
    } else if (e.altKey) {
        rotation += e.deltaY > 0 ? 9 : -9;
    } else {
        const rect = img.getBoundingClientRect();

        const posX = e.clientX - (rect.left + rect.width / 2);
        const posY = e.clientY - (rect.top + rect.height / 2);

        const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
        scale *= zoomFactor;

        offsetX -= posX * (zoomFactor - 1);
        offsetY -= posY * (zoomFactor - 1);

    }
    
    updateTransform();
}, { passive: false });

let isDragging = false;
let lastX, lastY;

window.addEventListener("mousedown", e => {
    if (e.button !== 0) return;

    const point = getCanvasPointFromEvent(e);
    if (!point) return;

    const edge = getCropEdge(point.x, point.y);
    if (edge) {
        pushDrawHistory();
        draggingEdge = edge;
        cropCanvas.style.cursor = edge.cursor;
        return;
    }

    if (!shouldStartPan(e)) return;

    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    cropCanvas.style.cursor = drawCanvas.style.cursor = img.style.cursor = "grabbing";
});

window.addEventListener("mouseup", e => {
    if (e.button !== 0) return;
    
    isDragging = false;
    cropCanvas.style.cursor = drawCanvas.style.cursor = img.style.cursor = "auto";
});

window.addEventListener("mousemove", e => {
    if (!isDragging) return;
    offsetX += e.clientX - lastX;
    offsetY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    updateTransform();
});

window.addEventListener("keydown", (e) => {
    if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) {
        activeKeyCodes.add(e.code);
    }

    if (e.repeat) return;

    const handled = handleShortcutBinding(e);
    if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
    }
}, true);

window.addEventListener("keyup", (e) => {
    activeKeyCodes.delete(e.code);
}, true);

window.addEventListener("blur", () => {
    activeKeyCodes.clear();
}, true);

window.addEventListener("keydown", e => {
    if (["KeyQ", "KeyE", "KeyH", "KeyV"].includes(e.code) || (e.ctrlKey && ["KeyC", "KeyS"].includes(e.code))) return;

    switch (e.code) {
        case "KeyQ": rotation -= 90; break;
        case "KeyE": rotation += 90; break;
        case "KeyH": flipX *= -1; break;
        case "KeyV": flipY *= -1; break;
        case "ArrowUp": offsetY += 50; break;
        case "ArrowDown": offsetY -= 50; break;
        case "ArrowLeft": offsetX += 50; break;
        case "ArrowRight": offsetX -= 50; break;
        case "KeyC": if (e.ctrlKey) copyImageToClipboard(); break;
        case "KeyS": if (e.ctrlKey) downloadImage(); break;
    }
    updateTransform();
});

async function copyImageToClipboard() {
    if (!img || img.src === "" || !img.complete) {
        console.error("Image not loaded yet");
        return;
    }
    
    try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const canvasCtx = canvas.getContext("2d");
        canvasCtx.drawImage(img, 0, 0);
        
        canvas.toBlob(async (blob) => {
            try {
                const data = [new ClipboardItem({ "image/png": blob })];
                await navigator.clipboard.write(data);
                console.log("✓ Image copied to clipboard");
            } catch (e) {
                console.error("Clipboard write failed:", e.message);
                alert("Copy failed. Please try right-click > Copy image instead.");
            }
        }, "image/png");
    } catch (e) {
        console.error("Copy error:", e);
    }
}

function downloadImage() {
    if (!originalImageBlob) return;
    const url = URL.createObjectURL(originalImageBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = imageFileName || "image";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function getNormalizedCropRect() {
    if (!cropRect || !img.naturalWidth || !img.naturalHeight) {
        return { x: 0, y: 0, w: img.naturalWidth || 1, h: img.naturalHeight || 1 };
    }

    const left = Math.min(cropRect.x, cropRect.x + cropRect.w);
    const top = Math.min(cropRect.y, cropRect.y + cropRect.h);
    const right = Math.max(cropRect.x, cropRect.x + cropRect.w);
    const bottom = Math.max(cropRect.y, cropRect.y + cropRect.h);

    const x = Math.max(0, Math.min(img.naturalWidth - 1, Math.round(left)));
    const y = Math.max(0, Math.min(img.naturalHeight - 1, Math.round(top)));
    const maxRight = Math.max(x + 1, Math.min(img.naturalWidth, Math.round(right)));
    const maxBottom = Math.max(y + 1, Math.min(img.naturalHeight, Math.round(bottom)));

    return {
        x,
        y,
        w: maxRight - x,
        h: maxBottom - y
    };
}

function getEditedCanvas() {
    if (!img || img.src === "" || !img.complete) return null;

    const composed = document.createElement("canvas");
    composed.width = img.naturalWidth;
    composed.height = img.naturalHeight;

    const composedCtx = composed.getContext("2d");
    composedCtx.drawImage(img, 0, 0);
    applyTransparentDrawMask(composedCtx, composed.width, composed.height);
    composedCtx.drawImage(getDrawLayerForExport(), -2, -2);

    const crop = getNormalizedCropRect();
    if (crop.x === 0 && crop.y === 0 && crop.w === img.naturalWidth && crop.h === img.naturalHeight) {
        return composed;
    }

    const result = document.createElement("canvas");
    result.width = crop.w;
    result.height = crop.h;
    result.getContext("2d").drawImage(composed, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
    return result;
}

function getDrawLayerForExport() {
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = drawCanvas.width;
    exportCanvas.height = drawCanvas.height;

    const exportCtx = exportCanvas.getContext("2d");
    exportCtx.drawImage(drawCanvas, 0, 0);

    const imageData = exportCtx.getImageData(0, 0, exportCanvas.width, exportCanvas.height);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
        const isBackgroundColor =
            Math.abs(data[i] - 17) <= 1 &&
            Math.abs(data[i + 1] - 17) <= 1 &&
            Math.abs(data[i + 2] - 17) <= 1;

        if (isBackgroundColor) {
            data[i + 3] = 0;
        }
    }

    exportCtx.putImageData(imageData, 0, 0);
    return exportCanvas;
}

function applyTransparentDrawMask(targetCtx, targetWidth, targetHeight) {
    const drawCtx = drawCanvas.getContext("2d");
    const drawData = drawCtx.getImageData(0, 0, drawCanvas.width, drawCanvas.height).data;
    const targetImageData = targetCtx.getImageData(0, 0, targetWidth, targetHeight);
    const targetData = targetImageData.data;

    for (let y = 0; y < drawCanvas.height; y++) {
        for (let x = 0; x < drawCanvas.width; x++) {
            const drawIndex = (y * drawCanvas.width + x) * 4;
            const alpha = drawData[drawIndex + 3];
            if (!alpha) continue;

            const isTransparentBrush =
                Math.abs(drawData[drawIndex] - 17) <= 1 &&
                Math.abs(drawData[drawIndex + 1] - 17) <= 1 &&
                Math.abs(drawData[drawIndex + 2] - 17) <= 1;

            if (!isTransparentBrush) continue;

            const targetX = x - 2;
            const targetY = y - 2;
            if (targetX < 0 || targetY < 0 || targetX >= targetWidth || targetY >= targetHeight) continue;

            const targetIndex = (targetY * targetWidth + targetX) * 4;
            const remainingAlpha = Math.max(0, targetData[targetIndex + 3] - alpha);
            targetData[targetIndex + 3] = remainingAlpha;

            if (remainingAlpha === 0) {
                targetData[targetIndex] = 0;
                targetData[targetIndex + 1] = 0;
                targetData[targetIndex + 2] = 0;
            }
        }
    }

    targetCtx.putImageData(targetImageData, 0, 0);
}

async function copyEditedImageToClipboard() {
    const canvas = getEditedCanvas();
    if (!canvas) return;

    canvas.toBlob(async (blob) => {
        try {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
            console.log("Edited image copied to clipboard");
        } catch (e) {
            console.error("Edited image copy failed:", e.message);
            alert("Copy failed. Please try saving the edited image instead.");
        }
    }, "image/png");
}

function getEditedFileName() {
    const baseName = imageFileName || "image";
    const dotIndex = baseName.lastIndexOf(".");
    if (dotIndex > 0) {
        return `${baseName.slice(0, dotIndex)}-edited.png`;
    }
    return `${baseName}-edited.png`;
}

function downloadEditedImage() {
    const canvas = getEditedCanvas();
    if (!canvas) return;

    canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = getEditedFileName();
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, "image/png");
}

function openImageInNewTab() {
    if (!src) return;
    const urlWithFlag = src + (src.includes('?') ? '&' : '?') + 'noredirect=1';
    chrome.runtime.sendMessage({
        action: "openBackgroundTab",
        url: urlWithFlag
    });
}

async function copyImageLinkToClipboard() {
    if (!src) return;
    try {
        await navigator.clipboard.writeText(src);
        console.log("✓ Image link copied to clipboard");
    } catch (e) {
        console.error("Copy link failed:", e.message);
    }
}

let rightClickX = 0;
let rightClickY = 0;

window.addEventListener("mousedown", (e) => {
    if (e.button === 2) {
        rightClickX = e.clientX;
        rightClickY = e.clientY;
    }
});

window.addEventListener("contextmenu", e => {
    e.preventDefault();
    
    const existing = document.getElementById("context-menu");
    if (existing) existing.remove();
    
    const dx = Math.abs(e.clientX - rightClickX);
    const dy = Math.abs(e.clientY - rightClickY);
    
    if (dx > 5 || dy > 5) return;
    
    const menu = document.createElement("div");
    menu.id = "context-menu";
    menu.className = "imager-context-menu";
    menu.style.left = `${e.clientX}px`;
    menu.style.top = `${e.clientY}px`;
    
    const items = [
        { text: "Open in new tab", hint: getShortcutHint("imagerShortcutOpenNewTab"), action: openImageInNewTab, disabled: !src },
        { text: "Copy original", hint: getShortcutHint("imagerShortcutCopyOriginal"), action: copyImageToClipboard },
        { text: "Save original", hint: getShortcutHint("imagerShortcutSaveOriginal"), action: downloadImage },
        { type: "separator" },
        { text: "Copy edited image", hint: getShortcutHint("imagerShortcutCopyEdited"), action: copyEditedImageToClipboard },
        { text: "Save edited image", hint: getShortcutHint("imagerShortcutSaveEdited"), action: downloadEditedImage },
        { type: "separator" },
        { text: "Copy image link", hint: getShortcutHint("imagerShortcutCopyLink"), action: copyImageLinkToClipboard, disabled: !src }
    ];
    
    items.forEach((item) => {
        if (item.type === "separator") {
            menu.appendChild(document.createElement("hr"));
            return;
        }

        const button = document.createElement("button");
        button.type = "button";
        button.disabled = !!item.disabled;
        button.innerHTML = `
            <span>${item.text}</span>
            ${item.hint ? `<kbd>${item.hint}</kbd>` : ""}
        `;
        button.addEventListener("click", () => {
            if (item.disabled) return;
            item.action();
            menu.remove();
        });
        menu.appendChild(button);
    });
    
    document.body.appendChild(menu);

    const rect = menu.getBoundingClientRect();
    const nextLeft = Math.min(e.clientX, window.innerWidth - rect.width - 8);
    const nextTop = Math.min(e.clientY, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(8, nextLeft)}px`;
    menu.style.top = `${Math.max(8, nextTop)}px`;
    
    const closeHandler = (closeEvent) => {
        if (!menu || !menu.contains(closeEvent.target)) {
            if (menu && menu.parentNode) menu.remove();
            document.removeEventListener("click", closeHandler);
        }
    };
    document.addEventListener("click", closeHandler);
});

window.addEventListener("dblclick", (e) => {
    if (isDrawControlsEvent(e)) return;

    const rect = getFitRect();
    const fitScale = getFitScale(rect);

    if (Math.abs(scale - fitScale) > 0.001) {
        fitToScreen();
    } else {
        scale = 1;
        centerRectInViewport(rect);
    }
    
    updateTransform();
});



const ctx = drawCanvas.getContext("2d");
let drawing = false;
let drawColor, drawSize;
const legacyDrawingHandlersDisabled = true;

chrome.storage.local.get([
    "imagerDrawColor",
    "imagerDrawSize",
    "imagerShowDrawControls",
    "imagerInputMode",
    "imagerDrawBinding",
    "imagerEraseBinding",
    "imagerPanBinding",
    ...Object.keys(DEFAULT_SHORTCUT_BINDINGS)
], (data) => {
    drawColor = data.imagerDrawColor || "#111111";
    drawSize = clampDrawSize(data.imagerDrawSize || 15);
    showDrawControls = !!data.imagerShowDrawControls;
    inputMode = data.imagerInputMode || "bindings";
    if (!showDrawControls && inputMode === "toolbar") {
        inputMode = "bindings";
    }
    drawBinding = normalizeBinding(data.imagerDrawBinding, DEFAULT_DRAW_BINDING);
    eraseBinding = normalizeBinding(data.imagerEraseBinding, DEFAULT_ERASE_BINDING);
    panBinding = normalizeBinding(data.imagerPanBinding, DEFAULT_PAN_BINDING);
    Object.keys(DEFAULT_SHORTCUT_BINDINGS).forEach((name) => {
        shortcutBindings[name] = normalizeBinding(data[name], DEFAULT_SHORTCUT_BINDINGS[name]);
    });
    updateDrawControls();
});

window.addEventListener("mousedown", (e) => {
    if (legacyDrawingHandlersDisabled) return;
    if (e.button === 1) {
        drawing = true;
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.moveTo(e.offsetX, e.offsetY);
    } else if (e.button === 2) {
        drawing = true;
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.moveTo(e.offsetX, e.offsetY);
    }
});

cropCanvas.addEventListener("mousemove", (e) => {
    if (drawing) {
        ctx.lineTo(e.offsetX, e.offsetY);
        ctx.lineWidth = drawSize;
        ctx.lineCap = "round";
        ctx.strokeStyle = drawColor;
        ctx.stroke();
    }
});

window.addEventListener("mouseup", () => {
    drawing = false;
    ctx.globalCompositeOperation = "source-over";
});


let cropRect;
let preciseDrawing = false;
let preciseLastDrawPoint = null;

window.addEventListener("mousedown", (e) => {
    if (isDrawControlsEvent(e)) return;
    if (isCropEdgeEvent(e)) return;
    if (!shouldStartPan(e)) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    cropCanvas.style.cursor = drawCanvas.style.cursor = img.style.cursor = "grabbing";
}, true);

window.addEventListener("mouseup", () => {
    isDragging = false;
    cropCanvas.style.cursor = drawCanvas.style.cursor = img.style.cursor = "auto";
}, true);

window.addEventListener("mousedown", (e) => {
    if (isDrawControlsEvent(e)) return;
    if (isCropEdgeEvent(e)) return;
    const drawAction = getDrawActionFromEvent(e);
    const shouldBlockLegacyDrawing = e.button === 1 || e.button === 2;
    if (!drawAction) {
        if (e.button === 2) {
            rightClickX = e.clientX;
            rightClickY = e.clientY;
        }

        if (shouldBlockLegacyDrawing) {
            e.stopImmediatePropagation();
        }
        return;
    }

    const point = getCanvasPointFromEvent(e);
    if (!point) return;

    if (e.button === 2) {
        rightClickX = e.clientX;
        rightClickY = e.clientY;
    }

    e.preventDefault();
    e.stopImmediatePropagation();

    preciseDrawing = true;
    preciseLastDrawPoint = point;
    pushDrawHistory();
    ctx.globalCompositeOperation = drawAction === "erase" ? "destination-out" : "source-over";
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
}, true);

window.addEventListener("mousemove", (e) => {
    if (!preciseDrawing) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const point = getCanvasPointFromEvent(e);
    if (!point) {
        preciseLastDrawPoint = null;
        return;
    }

    ctx.lineWidth = drawSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = drawColor;
    ctx.beginPath();

    if (preciseLastDrawPoint) {
        ctx.moveTo(preciseLastDrawPoint.x, preciseLastDrawPoint.y);
    } else {
        ctx.moveTo(point.x, point.y);
    }

    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    preciseLastDrawPoint = point;
}, true);

window.addEventListener("mouseup", () => {
    if (!preciseDrawing) return;

    preciseDrawing = false;
    preciseLastDrawPoint = null;
    ctx.globalCompositeOperation = "source-over";
}, true);

function getCanvasPointFromEvent(e) {
    return getTransformedElementPoint(e, cropCanvas, offsetX - 2, offsetY - 2);
}

function getTransformedElementPoint(e, element, translateX, translateY) {
    const width = element.width || element.naturalWidth;
    const height = element.height || element.naturalHeight;
    if (!width || !height || !scale) return null;

    const centerX = width / 2;
    const centerY = height / 2;
    const scaleX = scale * flipX;
    const scaleY = scale * flipY;
    if (!scaleX || !scaleY) return null;

    const angle = -normalizedRotationRadians();
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const scaledX = (e.clientX - translateX - centerX) / scaleX;
    const scaledY = (e.clientY - translateY - centerY) / scaleY;
    const x = scaledX * cos - scaledY * sin + centerX;
    const y = scaledX * sin + scaledY * cos + centerY;

    if (x < 0 || y < 0 || x > width || y > height) {
        return null;
    }

    return { x, y };
}

function isCropEdgeEvent(e) {
    if (e.button !== 0 || !cropRect) return false;
    const point = getCanvasPointFromEvent(e);
    return !!point && !!getCropEdge(point.x, point.y);
}

function isDrawControlsEvent(e) {
    if (!drawControlsEl || drawControlsEl.classList.contains("hidden")) return false;

    if (document.elementsFromPoint(e.clientX, e.clientY).includes(drawControlsEl)) {
        return true;
    }

    const rect = drawControlsEl.getBoundingClientRect();
    return e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
}

function getDrawActionFromEvent(e) {
    if (inputMode === "toolbar") {
        if (!showDrawControls || !activeDrawTool || e.button !== 0) return null;
        return activeDrawTool;
    }

    if (matchesBinding(e, eraseBinding)) return "erase";
    if (matchesBinding(e, drawBinding)) return "draw";
    return null;
}

function handleShortcutBinding(e) {
    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutRotateLeft)) {
        rotation -= 90;
        updateTransform();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutRotateRight)) {
        rotation += 90;
        updateTransform();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutFlipHorizontal)) {
        flipX *= -1;
        updateTransform();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutFlipVertical)) {
        flipY *= -1;
        updateTransform();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutCopyOriginal)) {
        copyImageToClipboard();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutSaveOriginal)) {
        downloadImage();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutUndo)) {
        undoDrawing();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutRedo) ||
        matchesKeyBinding(e, shortcutBindings.imagerShortcutRedoAlt)) {
        redoDrawing();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutOpenNewTab)) {
        openImageInNewTab();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutCopyEdited)) {
        copyEditedImageToClipboard();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutSaveEdited)) {
        downloadEditedImage();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutCopyLink)) {
        copyImageLinkToClipboard();
        return true;
    }

    if (matchesKeyBinding(e, shortcutBindings.imagerShortcutClearDrawing)) {
        clearDrawing();
        return true;
    }

    return false;
}

function matchesKeyBinding(e, binding) {
    if (!binding) return false;
    return binding.type === "key" &&
        e.code === binding.code &&
        e.ctrlKey === binding.ctrl &&
        e.shiftKey === binding.shift &&
        e.altKey === binding.alt &&
        e.metaKey === binding.meta;
}

function shouldStartPan(e) {
    if (isCropEdgeEvent(e)) return false;
    if (getDrawActionFromEvent(e)) return false;
    if (!panBinding) return false;

    if (inputMode === "toolbar") {
        return e.button === 1 || (e.button === 0 && !activeDrawTool);
    }

    return matchesBinding(e, panBinding);
}

function matchesBinding(e, binding) {
    if (!binding) return false;
    if (binding.type === "key") {
        return e.button === 0 &&
            activeKeyCodes.has(binding.code) &&
            e.ctrlKey === binding.ctrl &&
            e.shiftKey === binding.shift &&
            e.altKey === binding.alt &&
            e.metaKey === binding.meta;
    }

    return e.button === binding.button &&
        e.ctrlKey === binding.ctrl &&
        e.shiftKey === binding.shift &&
        e.altKey === binding.alt &&
        e.metaKey === binding.meta;
}

function normalizeBinding(value, fallback) {
    if (value === null) return null;
    if (!fallback && (!value || typeof value !== "object")) return null;
    if (!value || typeof value !== "object") return { ...fallback };

    const type = value.type || (Number.isInteger(value.button) ? "mouse" : "key");
    if (type === "mouse") {
        return {
            type,
            button: Number.isInteger(value.button) ? value.button : fallback?.button,
            ctrl: !!value.ctrl,
            shift: !!value.shift,
            alt: !!value.alt,
            meta: !!value.meta
        };
    }

    return {
        type,
        code: value.code || fallback?.code || "KeyQ",
        key: value.key || fallback?.key || "q",
        ctrl: !!value.ctrl,
        shift: !!value.shift,
        alt: !!value.alt,
        meta: !!value.meta
    };
}

function updateDrawControls() {
    if (!drawControlsEl) {
        drawControlsEl = createDrawControls();
        document.body.appendChild(drawControlsEl);
    }

    const showToolButtons = inputMode === "toolbar";
    if (!showToolButtons) {
        activeDrawTool = null;
    }

    drawControlsEl.classList.toggle("hidden", !showDrawControls);
    drawControlsEl.querySelector('[data-role="size"]').value = clampDrawSize(drawSize || 15);
    drawControlsEl.querySelector('[data-role="size-output"]').value = `${clampDrawSize(drawSize || 15)} px`;
    drawControlsEl.querySelector('[data-role="color"]').value = normalizeColor(drawColor || "#111111");
    drawControlsEl.querySelector(".tool-buttons").hidden = !showToolButtons;
    drawControlsEl.querySelectorAll("[data-tool]").forEach((button) => {
        button.classList.toggle("active", button.dataset.tool === activeDrawTool);
    });
}

function createDrawControls() {
    const controls = document.createElement("div");
    controls.id = "drawControls";
    controls.innerHTML = `
        <div class="tool-buttons" hidden>
            <button type="button" data-tool="draw" title="Draw">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
                    <path d="M14 7l3 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                </svg>
            </button>
            <button type="button" data-tool="erase" title="Erase">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 15l8-8a2.8 2.8 0 0 1 4 0l3 3a2.8 2.8 0 0 1 0 4l-6 6H7l-3-3a1.4 1.4 0 0 1 0-2z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
                    <path d="M10 20h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                </svg>
            </button>
        </div>
        <label>
            <span>Size</span>
            <input type="range" min="1" max="128" step="1" data-role="size">
        </label>
        <output data-role="size-output">15 px</output>
        <input type="color" data-role="color">
        <button type="button" data-role="clear" title="Clear drawing">×</button>
    `;

    controls.addEventListener("mousedown", (event) => {
        event.stopPropagation();
    });

    controls.querySelectorAll("[data-tool]").forEach((button) => {
        button.addEventListener("click", () => {
            activeDrawTool = activeDrawTool === button.dataset.tool ? null : button.dataset.tool;
            updateDrawControls();
        });
    });

    controls.querySelector('[data-role="size"]').addEventListener("input", (event) => {
        drawSize = clampDrawSize(event.target.value);
        controls.querySelector('[data-role="size-output"]').value = `${drawSize} px`;
        chrome.storage.local.set({ imagerDrawSize: drawSize });
    });

    controls.querySelector('[data-role="color"]').addEventListener("input", (event) => {
        drawColor = event.target.value;
        chrome.storage.local.set({ imagerDrawColor: drawColor });
    });

    controls.querySelector('[data-role="clear"]').addEventListener("click", clearDrawing);

    return controls;
}

function clearDrawing() {
    if (!confirm("Clear drawing?")) return;
    if (!hasDrawContent()) return;
    pushDrawHistory();
    ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
}

function resetDrawHistory() {
    drawUndoStack = [];
    drawRedoStack = [];
}

function pushDrawHistory() {
    if (!drawCanvas.width || !drawCanvas.height) return;
    drawUndoStack.push(createHistoryState());
    if (drawUndoStack.length > DRAW_HISTORY_LIMIT) drawUndoStack.shift();
    drawRedoStack = [];
}

function createHistoryState() {
    return {
        draw: ctx.getImageData(0, 0, drawCanvas.width, drawCanvas.height),
        crop: cropRect ? { ...cropRect } : null
    };
}

function restoreDrawState(state) {
    ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    ctx.putImageData(state.draw, 0, 0);
    cropRect = state.crop ? { ...state.crop } : cropRect;
    if (cropRect) drawCropOverlay();
    ctx.globalCompositeOperation = "source-over";
}

function undoDrawing() {
    if (!drawUndoStack.length) return;
    drawRedoStack.push(createHistoryState());
    restoreDrawState(drawUndoStack.pop());
}

function redoDrawing() {
    if (!drawRedoStack.length) return;
    drawUndoStack.push(createHistoryState());
    if (drawUndoStack.length > DRAW_HISTORY_LIMIT) drawUndoStack.shift();
    restoreDrawState(drawRedoStack.pop());
}

function hasDrawContent() {
    const data = ctx.getImageData(0, 0, drawCanvas.width, drawCanvas.height).data;
    for (let i = 3; i < data.length; i += 4) {
        if (data[i]) return true;
    }
    return false;
}

function getShortcutHint(name) {
    return formatBinding(shortcutBindings[name]);
}

function formatBinding(binding) {
    if (!binding) return "";

    const parts = [];
    if (binding.ctrl) parts.push("Ctrl");
    if (binding.shift) parts.push("Shift");
    if (binding.alt) parts.push("Alt");
    if (binding.meta) parts.push("Meta");
    parts.push(binding.type === "mouse" ? getMouseButtonName(binding.button) : getKeyName(binding));
    return parts.join("+");
}

function getMouseButtonName(button) {
    switch (button) {
        case 0: return "LMB";
        case 1: return "MMB";
        case 2: return "RMB";
        case 3: return "Mouse 4";
        case 4: return "Mouse 5";
        default: return `Mouse ${button}`;
    }
}

function getKeyName(binding) {
    if (binding.code?.startsWith("Key")) return binding.code.slice(3).toUpperCase();
    if (binding.code?.startsWith("Digit")) return binding.code.slice(5);
    return binding.key?.length === 1 ? binding.key.toUpperCase() : binding.key || binding.code;
}

function normalizeColor(color) {
    if (typeof color !== "string") return "#111111";
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    if (/^#[0-9a-f]{3}$/i.test(color)) {
        return "#" + color.slice(1).split("").map((char) => char + char).join("");
    }
    return "#111111";
}

function clampDrawSize(value) {
    return Math.max(1, Math.min(128, Number(value) || 15));
}

let draggingEdge = null;
const cropCtx = cropCanvas.getContext("2d");

function drawCropOverlay() {
    cropCtx.clearRect(0, 0, cropCanvas.width, cropCanvas.height);

    cropCtx.save();
    cropCtx.fillStyle = "#111";
    cropCtx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
    cropCtx.clearRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    cropCtx.restore();
}

window.addEventListener("mouseup", () => draggingEdge = null);
cropCanvas.addEventListener("mousemove", (e) => {
    const point = getCanvasPointFromEvent(e);

    if (!draggingEdge) {
        const edge = point ? getCropEdge(point.x, point.y) : null;
        if (edge)
            cropCanvas.style.cursor = edge.cursor;
        else
            cropCanvas.style.cursor = "auto";
        return;
    }

    if (!point) return;
    const { x, y } = point;

    if (draggingEdge.name === "left") {
        cropRect.w += cropRect.x - x;
        cropRect.x = x;
    }
    if (draggingEdge.name === "right") {
        cropRect.w = x - cropRect.x;
    }
    if (draggingEdge.name === "top") {
        cropRect.h += cropRect.y - y;
        cropRect.y = y;
    }
    if (draggingEdge.name === "bottom") {
        cropRect.h = y - cropRect.y;
    }

    drawCropOverlay();
});

function getCropEdge(x, y) {
    const margin = 10;
    if (Math.abs(x - cropRect.x) < margin) return { name: "left", cursor: "ew-resize" };
    if (Math.abs(x - (cropRect.x + cropRect.w)) < margin) return { name: "right", cursor: "ew-resize" };
    if (Math.abs(y - cropRect.y) < margin) return { name: "top", cursor: "ns-resize" };
    if (Math.abs(y - (cropRect.y + cropRect.h)) < margin) return { name: "bottom", cursor: "ns-resize" };

    return null;
}
