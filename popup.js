const DEFAULT_BINDINGS = {
    imagerDrawBinding: { type: "mouse", button: 1, ctrl: false, shift: false, alt: false, meta: false },
    imagerEraseBinding: { type: "mouse", button: 2, ctrl: false, shift: false, alt: false, meta: false },
    imagerPanBinding: { type: "mouse", button: 0, ctrl: false, shift: false, alt: false, meta: false },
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

const SHORTCUTS = [
    ["imagerShortcutRotateLeft", "Rotate left"],
    ["imagerShortcutRotateRight", "Rotate right"],
    ["imagerShortcutFlipHorizontal", "Flip horizontal"],
    ["imagerShortcutFlipVertical", "Flip vertical"],
    ["imagerShortcutCopyOriginal", "Copy original"],
    ["imagerShortcutSaveOriginal", "Save original"],
    ["imagerShortcutUndo", "Undo"],
    ["imagerShortcutRedo", "Redo"],
    ["imagerShortcutRedoAlt", "Redo alternative"],
    ["imagerShortcutOpenNewTab", "Open in new tab"],
    ["imagerShortcutCopyEdited", "Copy edited image"],
    ["imagerShortcutSaveEdited", "Save edited image"],
    ["imagerShortcutCopyLink", "Copy image link"],
    ["imagerShortcutClearDrawing", "Clear drawing"]
];

const fields = [
    "imagerEnabled",
    "imagerDrawSize",
    "imagerDrawColor",
    "imagerShowDrawControls",
    "imagerInputMode",
    ...Object.keys(DEFAULT_BINDINGS)
];

const drawSizeValue = document.getElementById("drawSizeValue");
let capturingBindingName = null;
const currentBindings = {};

renderShortcutRows();

chrome.storage.local.get(fields, (data) => {
    setField("imagerEnabled", data.imagerEnabled !== false);
    setField("imagerDrawSize", clampDrawSize(data.imagerDrawSize || 15));
    setField("imagerDrawColor", data.imagerDrawColor || "#111111");
    setField("imagerShowDrawControls", !!data.imagerShowDrawControls);
    setField("imagerInputMode", data.imagerInputMode || "bindings");

    Object.entries(DEFAULT_BINDINGS).forEach(([name, fallback]) => {
        setBindingText(name, normalizeBinding(data[name], fallback));
    });

    updateDrawSizeValue(data.imagerDrawSize || 15);
    updateBindingVisibility(data.imagerInputMode || "bindings");
});

document.getElementById("settingsBtn").addEventListener("click", () => switchView("settings"));
document.getElementById("backBtn").addEventListener("click", () => switchView("main"));
document.addEventListener("input", handleFieldChange);
document.addEventListener("change", handleFieldChange);

document.querySelectorAll(".binding-button").forEach((button) => {
    button.addEventListener("click", () => startCapturingBinding(button));
});

document.addEventListener("mousedown", (event) => {
    if (!capturingBindingName) return;

    event.preventDefault();
    event.stopPropagation();

    saveBinding({
        type: "mouse",
        button: event.button,
        ctrl: event.ctrlKey,
        shift: event.shiftKey,
        alt: event.altKey,
        meta: event.metaKey
    });
}, true);

document.addEventListener("contextmenu", (event) => {
    if (!capturingBindingName) return;
    event.preventDefault();
}, true);

document.addEventListener("keydown", (event) => {
    if (!capturingBindingName) return;

    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
        stopCapturingBinding();
        return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
        clearBinding();
        return;
    }

    if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;

    saveBinding({
        type: "key",
        code: event.code,
        key: event.key,
        ctrl: event.ctrlKey,
        shift: event.shiftKey,
        alt: event.altKey,
        meta: event.metaKey
    });
}, true);

function clearBinding() {
    const bindingName = capturingBindingName;
    if (!bindingName) return;

    chrome.storage.local.set({ [bindingName]: null }, () => {
        currentBindings[bindingName] = null;
        stopCapturingBinding();
        setBindingText(bindingName, null);
        broadcastSettingChanged(bindingName, null);
    });
}

function handleFieldChange(event) {
    const field = event.target;
    if (!fields.includes(field.name) || field.name in DEFAULT_BINDINGS) return;
    if (field.type === "radio" && !field.checked) return;

    let value = field.type === "checkbox"
        ? field.checked
        : field.type === "range"
            ? clampDrawSize(field.value)
            : field.value;

    const updates = { [field.name]: value };

    if (field.name === "imagerShowDrawControls" && !value) {
        updates.imagerInputMode = "bindings";
        setField("imagerInputMode", "bindings");
        updateBindingVisibility("bindings");
    }

    if (field.name === "imagerInputMode") {
        updates.imagerShowDrawControls = true;
        setField("imagerShowDrawControls", true);
    }

    chrome.storage.local.set(updates);
    Object.entries(updates).forEach(([name, nextValue]) => {
        broadcastSettingChanged(name, nextValue);
    });

    if (field.name === "imagerDrawSize") updateDrawSizeValue(value);
    if (field.name === "imagerInputMode") updateBindingVisibility(value);
}

function renderShortcutRows() {
    const container = document.getElementById("shortcutBindings");
    container.innerHTML = SHORTCUTS.map(([name, label]) => `
        <div class="binding-row">
            <span>
                <strong>${label}</strong>
            </span>
            <button type="button" class="binding-button" data-binding="${name}"></button>
        </div>
    `).join("");
}

function switchView(view) {
    document.getElementById("mainView").classList.toggle("hidden", view !== "main");
    document.getElementById("settingsView").classList.toggle("hidden", view !== "settings");
}

function setField(name, value) {
    const fieldsByName = document.querySelectorAll(`[name="${name}"]`);
    const field = fieldsByName[0];
    if (!field) return;

    if (field.type === "radio") {
        fieldsByName.forEach((item) => {
            item.checked = item.value === value;
        });
    } else if (field.type === "checkbox") {
        field.checked = !!value;
    } else {
        field.value = value;
    }
}

function updateDrawSizeValue(value) {
    drawSizeValue.textContent = `${clampDrawSize(value)} px`;
}

function updateBindingVisibility(mode) {
    document.getElementById("toolBindingsCard").classList.toggle("hidden", mode === "toolbar");
}

function startCapturingBinding(button) {
    capturingBindingName = button.dataset.binding;
    document.querySelectorAll(".binding-button").forEach((item) => {
        item.classList.toggle("capturing", item === button);
        if (item === button) item.textContent = "Press...";
    });
}

function saveBinding(binding) {
    chrome.storage.local.set({ [capturingBindingName]: binding });
    broadcastSettingChanged(capturingBindingName, binding);
    setBindingText(capturingBindingName, binding);
    stopCapturingBinding();
}

function stopCapturingBinding() {
    const bindingName = capturingBindingName;
    capturingBindingName = null;
    document.querySelectorAll(".binding-button").forEach((button) => {
        button.classList.remove("capturing");
    });

    if (bindingName) {
        setBindingText(bindingName, currentBindings[bindingName]);
    }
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

function setBindingText(name, binding) {
    currentBindings[name] = binding;

    const id = {
        imagerDrawBinding: "drawBindingText",
        imagerEraseBinding: "eraseBindingText",
        imagerPanBinding: "panBindingText"
    }[name] || `${name}Text`;

    const target = document.getElementById(id);
    if (target) target.textContent = "Click to change";

    const button = document.querySelector(`[data-binding="${name}"]`);
    if (button && button.dataset.binding !== capturingBindingName) {
        button.textContent = formatBinding(binding);
    }
}

function formatBinding(binding) {
    if (!binding) return "Unbound";

    const parts = [];
    if (binding.ctrl) parts.push("Ctrl");
    if (binding.shift) parts.push("Shift");
    if (binding.alt) parts.push("Alt");
    if (binding.meta) parts.push("Meta");
    parts.push(binding.type === "mouse" ? getMouseButtonName(binding.button) : getKeyName(binding));
    return parts.join(" + ");
}

function getMouseButtonName(button) {
    switch (button) {
        case 0: return "Left Mouse";
        case 1: return "Middle Mouse";
        case 2: return "Right Mouse";
        case 3: return "Back Mouse";
        case 4: return "Forward Mouse";
        default: return `Mouse ${button}`;
    }
}

function getKeyName(binding) {
    if (binding.code?.startsWith("Key")) return binding.code.slice(3).toUpperCase();
    if (binding.code?.startsWith("Digit")) return binding.code.slice(5);
    return binding.key?.length === 1 ? binding.key.toUpperCase() : binding.key || binding.code;
}

function clampDrawSize(value) {
    return Math.max(1, Math.min(128, Number(value) || 15));
}

function broadcastSettingChanged(name, value) {
    chrome.tabs.query({}, (tabs) => {
        const viewerUrl = chrome.runtime.getURL("imager.html");
        tabs.forEach((tab) => {
            if (!tab.url || !tab.url.startsWith(viewerUrl)) return;

            chrome.tabs.sendMessage(tab.id, {
                type: "setting_changed",
                name,
                value
            }, () => {
                if (chrome.runtime.lastError) {}
            });
        });
    });
}

document.getElementById("exportBtn").addEventListener("click", exportSettings);
document.getElementById("importBtn").addEventListener("click", () => document.getElementById("importFile").click());
document.getElementById("importFile").addEventListener("change", importSettings);
document.getElementById("resetBtn").addEventListener("click", resetSettings);

function exportSettings() {
    chrome.storage.local.get(fields, (data) => {
        const payload = {
            name: "Imager",
            exportedAt: new Date().toISOString(),
            settings: data
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `imager-settings-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
}

function importSettings(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = JSON.parse(reader.result);
            const settings = parsed.settings && typeof parsed.settings === "object" ? parsed.settings : parsed;
            const nextSettings = {};

            fields.forEach((field) => {
                if (field in settings) nextSettings[field] = settings[field];
            });

            chrome.storage.local.set(nextSettings, () => {
                Object.entries(nextSettings).forEach(([name, value]) => broadcastSettingChanged(name, value));
                location.reload();
            });
        } catch (error) {
            alert(`Import failed: ${error.message}`);
        } finally {
            event.target.value = "";
        }
    };
    reader.readAsText(file);
}

function resetSettings() {
    if (!confirm("Delete all Imager settings?")) return;

    chrome.storage.local.remove(fields, () => {
        fields.forEach((name) => {
            if (name in DEFAULT_BINDINGS) {
                broadcastSettingChanged(name, DEFAULT_BINDINGS[name]);
            }
        });
        broadcastSettingChanged("imagerEnabled", true);
        broadcastSettingChanged("imagerDrawSize", 15);
        broadcastSettingChanged("imagerDrawColor", "#111111");
        broadcastSettingChanged("imagerShowDrawControls", false);
        broadcastSettingChanged("imagerInputMode", "bindings");
        location.reload();
    });
}


document.querySelectorAll("[data-rate-link]").forEach((link) => {
    if (navigator.userAgent.includes("Firefox")) {
        link.href = link.dataset.firefoxUrl;
    }
});
