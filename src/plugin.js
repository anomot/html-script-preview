const { FileView, Modal, Notice, Plugin, Setting, TFolder, getLanguage } = require("obsidian");
const { createHash, randomUUID } = require("crypto");

function digest(value) {
    return createHash("sha256").update(value).digest("hex");
}

function label(english, chinese) {
    return getLanguage().startsWith("zh") ? chinese : english;
}

// This closure runs before the approved page. The page never gets the port.
// Its only inputs are a section name and native clicks on anchors.
function installNavigation(ticket) {
    const channel = new MessageChannel();
    const port = channel.port1;
    const send = port.postMessage.bind(port);
    const attribute = Function.call.bind(Element.prototype.getAttribute);
    const pathOf = Function.call.bind(Event.prototype.composedPath);
    const isAnchor = Object.prototype.isPrototypeOf.bind(HTMLAnchorElement.prototype);
    const prevent = Function.call.bind(Event.prototype.preventDefault);
    const getId = document.getElementById.bind(document);
    const getName = document.getElementsByName.bind(document);
    const scroll = Element.prototype.scrollIntoView;
    const decode = decodeURIComponent;
    const goTop = window.scrollTo.bind(window);
    document.currentScript.remove();

    function jump(fragment) {
        if (!fragment) return;
        let name = fragment.slice(1);
        if (!name) return goTop(0, 0);
        try {
            name = decode(name);
        } catch {
            // A literal percent sign is a valid character in an HTML id.
        }
        const target = getId(name) || getName(name)[0];
        if (target) scroll.call(target);
    }

    port.onmessage = event => jump(event.data);
    window.addEventListener("click", event => {
        if (event.defaultPrevented || event.button !== 0) return;
        const path = pathOf(event);
        for (let index = 0; index < path.length; index++) {
            if (!isAnchor(path[index])) continue;
            const href = attribute(path[index], "href");
            if (!href) return;
            prevent(event);
            if (href[0] === "#") jump(href);
            else if (event.isTrusted) send(href);
            return;
        }
    }, true);
    window.addEventListener("load", () => send(null), { once: true });
    parent.parent.postMessage({ ticket }, "*", [channel.port2]);
}

function policyHash(script) {
    return "'sha256-" + createHash("sha256").update(script).digest("base64") + "'";
}

function previewDocument(html, enabled, ticket, scriptHashes) {
    const sandbox = enabled ? "allow-scripts" : "";
    let scripts = enabled ? "'unsafe-inline'" : "'none'";
    let prefix = "";
    if (enabled && ticket) {
        const helper = "(" + installNavigation.toString() + ")(" + JSON.stringify(ticket) + ")";
        prefix = "<script>" + helper + "</script>";
        if (scriptHashes) scripts = [policyHash(helper), ...scriptHashes].join(" ");
    } else if (!enabled && /<a[\s>]/i.test(html)) {
        // Resolve native #links against the sandbox rather than the host app.
        prefix = '<base href="about:srcdoc">';
    }
    if (prefix) {
        const header = html.match(/^\s*<!doctype\s+html\s*>/i)?.[0] || "<!doctype html>";
        const body = html.startsWith(header) ? html.slice(header.length) : html;
        html = header + prefix + body;
    }

    // The outer policy constrains navigation of the child itself.
    const policy = [
        "default-src 'none'", enabled ? "base-uri 'none'" : "base-uri about:",
        "form-action 'none'", "frame-src 'none'",
        "connect-src 'none'", "worker-src 'none'", "img-src data:", "font-src data:",
        "media-src data:", "style-src 'unsafe-inline'", "script-src " + scripts
    ].join("; ");
    const source = 'srcdoc="' + html.replaceAll("&", "&amp;").replaceAll('"', "&quot;") + '"';
    return '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
        '<meta name="referrer" content="no-referrer">' +
        '<style>body{margin:0}iframe{display:block;border:0;width:100%;height:100vh}</style>' +
        '<iframe title="HTML" referrerpolicy="no-referrer" sandbox="' + sandbox + '" ' + source + '></iframe>';
}

function decodeFragment(name) {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

function collectNotePaths(data, paths) {
    const pending = [data];
    while (pending.length) {
        const value = pending.pop();
        if (typeof value === "string" && /\.md$/i.test(value) && !value.includes("\ufffd")) {
            paths.add(value);
        } else if (value && typeof value === "object") {
            for (const child of Object.values(value)) pending.push(child);
        }
    }
}

// Parse in a document with no browsing context. Nothing from the page is
// inserted into the application. Only validated JSON blocks can supply additional note paths.
function inspectPage(html, doc) {
    const inert = doc.implementation.createHTMLDocument("");
    const range = inert.createRange();
    range.selectNodeContents(inert.body);
    const tree = range.createContextualFragment(html);
    const links = new Set(Array.from(tree.querySelectorAll("a[href]"), element => element.getAttribute("href")));
    const result = { links, template: null, hashes: null };
    if (!/application\/json/i.test(html) || html.includes("\u0000")) return result;

    // A text match inside a comment, JS string or attribute is not a data block.
    // Check every candidate against the actual HTML parser using unique markers.
    const dataBlock = /(<script\b[^<>]*\stype\s*=\s*["']application\/json["'][^<>]*>)([^<]*)(<\/script\s*>)/gi;
    const parts = [];
    const markers = new Set();
    const notePaths = new Set();
    let start = 0;
    let marked = "";
    for (const match of html.matchAll(dataBlock)) {
        const [, opening, data] = match;
        try {
            collectNotePaths(JSON.parse(data), notePaths);
        } catch {
            return result;
        }
        const marker = randomUUID();
        markers.add(marker);
        const prefix = html.slice(start, match.index + opening.length);
        parts.push(prefix);
        marked += prefix + marker;
        start = match.index + opening.length + data.length;
    }
    if (!markers.size) return result;
    parts.push(html.slice(start));
    const checked = range.createContextualFragment(marked + html.slice(start));
    for (const script of checked.querySelectorAll("script")) {
        if (script.namespaceURI === "http://www.w3.org/1999/xhtml" &&
            script.getAttribute("type")?.toLowerCase() === "application/json" && !script.hasAttribute("src")) {
            markers.delete(script.textContent);
        }
    }
    if (markers.size) return result;
    result.notePaths = notePaths;
    // Only exact byte approvals may use paths when decoding could be lossy.
    if (html.includes("\ufffd")) return result;
    result.hashes = Array.from(tree.querySelectorAll("script:not([src])"))
        .filter(script => script.getAttribute("type")?.toLowerCase() !== "application/json")
        .map(script => policyHash(script.textContent));
    result.template = digest(JSON.stringify([parts, result.hashes]));
    return result;
}

function webTarget(href) {
    if (!/^https:\/\/[^/]/i.test(href) || /[\s\\\u0000-\u001f\u007f]/.test(href)) return null;
    let url;
    try {
        url = new URL(href);
    } catch {
        return null;
    }
    const host = url.hostname.replace(/\.$/, "");
    if (url.username || url.password || !host.includes(".") || host.startsWith("[") ||
        /\.(localhost|local|internal|lan|home\.arpa)$/i.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return url.href;
}

function noteTarget(href, source, vaultName) {
    if (!href || /[\u0000-\u001f\u007f\\]/.test(href) || href.startsWith("//")) return null;
    let path;
    let subpath = "";
    let relative = false;
    try {
        if (/^obsidian:\/\/open\?/i.test(href)) {
            const url = new URL(href);
            const params = url.searchParams;
            if (url.host !== "open" || url.username || url.password || url.pathname ||
                [...params.keys()].some(name => name !== "vault" && name !== "file") ||
                params.getAll("file").length !== 1 || params.getAll("vault").length > 1 ||
                (params.has("vault") && params.get("vault") !== vaultName)) return null;
            // Copied note URLs can omit the extension or encode a heading in file.
            path = params.get("file");
            const index = path.indexOf("#");
            if (index >= 0 && url.hash) return null;
            subpath = index < 0 ? url.hash : path.slice(index);
            if (index >= 0) path = path.slice(0, index);
            const name = path.split("/").pop();
            if (name && !name.includes(".")) path += ".md";
        } else {
            const index = href.indexOf("#");
            path = decodeURIComponent(index < 0 ? href : href.slice(0, index));
            if (index >= 0) subpath = href.slice(index);
            relative = !path.startsWith("/");
        }
    } catch {
        return null;
    }
    if (!/\.md$/i.test(path) || /[\\:?#\u0000-\u001f\u007f]/.test(path) || path.startsWith("//")) return null;
    const segments = relative ? source.split("/").slice(0, -1) : [];
    for (const part of path.split("/")) {
        if (part === "..") {
            if (!segments.length) return null;
            segments.pop();
        } else if (part && part !== ".") {
            if (part.startsWith(".")) return null;
            segments.push(part);
        }
    }
    return { path: segments.join("/"), subpath: decodeFragment(subpath) };
}

class ConfirmScripts extends Modal {
    constructor(view, path, confirm) {
        super(view.app);
        this.path = path;
        this.confirm = confirm;
    }

    onOpen() {
        this.setTitle(label("Trust this file version?", "信任这个文件的当前版本？"));
        this.contentEl.addClass("html-script-confirm");
        this.contentEl.createEl("code", { text: this.path, cls: "html-script-path" });
        this.contentEl.createEl("p", {
            text: label("Only allow scripts you have reviewed. Scripts can change this page, read what you type here and freeze the app.",
                "只开启你核对过的脚本。它能改变页面、读取你在页面上输入的内容，也可能让应用卡住。")
        });
        this.contentEl.createEl("p", {
            text: label("Remember on this device for this vault, path and file content. Turn off scripts in the preview to forget this choice.",
                "仅在本机的当前库记住。路径或内容改变后需要重新确认。关闭开关即可撤销。")
        });
        new Setting(this.contentEl)
            .addButton(button => button.setButtonText(label("Cancel", "取消")).onClick(() => this.close()))
            .addButton(button => button.setButtonText(label("Trust and enable", "信任并启用")).setCta().onClick(() => {
                this.close();
                this.confirm();
            }));
    }
}

class FileOptions extends Modal {
    constructor(view, state) {
        super(view.app);
        this.view = view;
        this.state = state;
    }

    onOpen() {
        const state = this.state;
        const choices = { ...state.options };
        const el = this.contentEl;
        this.setTitle(label("File settings", "当前文件设置"));
        el.addClass("html-script-confirm");
        el.createEl("code", { text: state.path, cls: "html-script-path" });
        el.createEl("p", { text: label("Applies only to this file on this device.", "仅对本机当前库中的这个文件生效。") });
        const option = (key, title, description) => {
            new Setting(el).setName(title).setDesc(description).addToggle(toggle =>
                toggle.setValue(choices[key]).onChange(value => { choices[key] = value; }));
        };
        option("auto", label("Refresh on save", "保存后自动刷新"),
            label("When paused, use Refresh to load the latest version.", "暂停后，可以点“刷新”载入最新内容。"));
        if (state.enabled && !state.pending) {
            option("notes", label("Open Markdown links", "打开同库笔记"),
                label("Open existing notes linked in the HTML or listed by full vault path in embedded JSON.", "允许打开当前库已有的笔记。链接须写在 HTML 原文中，或在内嵌 JSON 中列出完整库内路径。"));
            option("web", label("Open HTTPS links in Web viewer", "在内置浏览器打开 HTTPS 链接"),
                label("Clicking a link in this file will contact the linked website.", "点击文件原文中的链接时，内置浏览器会访问对应的网站。"));
            if (state.info.template) {
                option("data", label("Allow JSON data changes", "允许仅更新 JSON 数据"),
                    label("Keep approval when only embedded JSON changes. Only use trusted data. Inline event attributes are disabled.",
                        "仅当内嵌 JSON 变化时保留授权。只用于来源可信的数据。此模式会禁用行内事件属性。"));
            }
        } else {
            el.createEl("p", { text: state.pending
                ? label("Refresh before changing permissions.", "请先刷新，再修改权限。")
                : label("Link permissions are available after approving scripts.", "信任脚本后可单独开启链接权限。") });
        }
        new Setting(el)
            .addButton(button => button.setButtonText(label("Cancel", "取消")).onClick(() => this.close()))
            .addButton(button => button.setButtonText(label("Save", "保存")).setCta().onClick(() => {
                this.close();
                if (state === this.view.current) void this.view.saveOptions(state, choices);
            }));
    }
}

class HtmlPreview extends FileView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.generation = 0;
    }

    getViewType() { return "html-script-preview"; }
    getIcon() { return "file-code"; }
    getDisplayText() { return this.file?.basename || label("HTML preview", "HTML 预览"); }

    async onOpen() {
        this.contentEl.addClass("html-script-preview");
    }

    async onLoadFile(file) {
        this.clearPreview();
        await this.refresh(file);
    }

    clearPreview() {
        this.generation++;
        this.confirmation?.close();
        this.confirmation = null;
        this.disconnect?.();
        this.disconnect = null;
        this.port?.close();
        this.port = null;
        this.frame = null;
        this.staticReady = false;
        this.current = null;
        this.contentEl.empty();
    }

    async onUnloadFile() {
        this.fragment = "";
        this.clearPreview();
    }

    async onClose() {
        this.clearPreview();
        await super.onClose();
    }

    setEphemeralState(state) {
        super.setEphemeralState(state);
        this.fragment = typeof state?.subpath === "string" && state.subpath.startsWith("#") ? state.subpath : "";
        this.showSection();
    }

    showSection() {
        if (!this.fragment) return;
        if (this.current?.enabled) {
            this.port?.postMessage(this.fragment);
        } else if (this.staticReady) {
            // Navigate only within the current sandbox document. No page script
            // or same-origin access is needed for a native fragment link.
            const id = encodeURIComponent(decodeFragment(this.fragment.slice(1)));
            this.frame.contentWindow?.[0]?.location.replace("about:srcdoc#" + id);
        }
    }

    async saveOptions(state, choices) {
        try {
            const file = this.file;
            const page = await this.plugin.readPage(file);
            if (state !== this.current || file.path !== state.path) return;
            if (state.enabled && !state.pending && page.version === state.version) {
                this.plugin.remember(state.path, {
                    version: state.version, notes: choices.notes, web: choices.web,
                    template: choices.data ? state.info.template : null
                });
            } else if (!state.pending && page.version !== state.version) {
                new Notice(label("File changed. Review it again.", "文件已变更，请重新核对。"));
            }
            this.plugin.setPaused(file.path, !choices.auto);
            this.plugin.refreshOthers(file, null, !choices.auto);
        } catch (error) {
            new Notice(label("Could not save file settings.", "文件设置保存失败。"));
            console.error("Could not save HTML file settings", error);
        }
    }

    async refresh(file, approval, background = false) {
        const path = file.path;
        let generation = ++this.generation;
        try {
            const page = await this.plugin.readPage(file);
            if (generation !== this.generation || file.path !== path || this.file !== file) return;
            let grant = this.plugin.grant(path);
            const info = (approval || grant) && this.contentEl.ownerDocument
                ? inspectPage(page.html, this.contentEl.ownerDocument) : {};
            const changed = Boolean(grant && !this.plugin.matches(grant, page, info));
            if (changed) {
                this.plugin.remember(path, null);
                grant = null;
            }
            if (approval) {
                if (approval.path === path && approval.version === page.version) {
                    this.plugin.remember(path, page.version);
                    grant = { version: page.version };
                    this.plugin.refreshOthers(file, this);
                } else {
                    new Notice(label("File changed. Review it again.", "文件已变更，请重新核对。"));
                }
            }
            const auto = !this.plugin.paused(path);
            const previous = this.current;
            const pending = Boolean(background && !auto && previous?.path === path && previous.version !== page.version);
            const displayed = pending ? previous.page : page;
            const enabled = Boolean(grant && (!pending || previous.enabled));
            const options = { auto, notes: !!grant?.notes, web: !!grant?.web, data: !!grant?.template };
            if (previous?.path === path && previous.version === displayed.version &&
                previous.enabled === enabled && previous.options.data === options.data) {
                if (previous.pending !== pending || JSON.stringify(previous.options) !== JSON.stringify(options)) {
                    previous.pending = pending;
                    previous.options = options;
                    this.confirmation?.close();
                    this.renderToolbar(changed);
                }
                return;
            }
            this.clearPreview();
            generation = this.generation;
            this.current = { path, version: displayed.version, page: displayed, enabled, options, pending,
                info: pending ? previous.info : info };
            this.renderToolbar(changed);
            this.renderFrame(displayed, enabled);
        } catch (error) {
            if (generation !== this.generation) return;
            this.clearPreview();
            this.contentEl.createDiv({
                cls: "html-script-error",
                text: label("Preview stopped. Could not read the file or its trust setting.",
                    "预览已停止。无法读取文件或保存信任设置。")
            });
            console.error("HTML preview failed", error);
        }
    }

    renderToolbar(changed) {
        const state = this.current;
        let toolbar = this.contentEl.querySelector(".html-script-toolbar");
        if (toolbar) toolbar.empty();
        else toolbar = this.contentEl.createDiv({ cls: "html-script-toolbar" });
        let message = label("Scripts off by default", "默认关闭网页脚本");
        if (changed) message = label("File changed. Review again.", "文件已变更，请重新确认");
        if (state.enabled) message = state.options.data
            ? label("Trusted with JSON updates", "已允许 JSON 数据更新")
            : label("Trusted for this version", "已信任当前版本");
        if (state.pending) message = label("Update available", "有新内容，点刷新查看");
        const status = toolbar.createSpan({ cls: "html-script-status", text: message });
        if (state.enabled) status.addClass("html-script-on");
        const title = label("Run scripts", "运行脚本");
        toolbar.createSpan({ text: title });
        const toggle = toolbar.createEl("button", {
            cls: "html-script-switch",
            attr: { type: "button", role: "switch", "aria-checked": String(state.enabled), "aria-label": title }
        });
        toggle.disabled = !state.enabled && state.pending;
        toggle.addEventListener("click", () => {
            if (state !== this.current || this.file?.path !== state.path) return;
            if (!state.enabled) {
                this.confirmation = new ConfirmScripts(this, state.path, () => {
                    if (state === this.current) void this.refresh(this.file, state);
                });
                this.confirmation.open();
            } else {
                this.plugin.revoke(this.file);
            }
        });
        if (!state.options.auto) {
            toolbar.createEl("button", { text: label("Refresh", "刷新"), cls: "html-script-refresh" })
                .addEventListener("click", () => { void this.refresh(this.file); });
        }
        const settings = toolbar.createEl("button", {
            cls: "html-script-options",
            text: state.options.auto ? label("File settings", "文件设置") : label("Paused · Settings", "已暂停 · 文件设置")
        });
        settings.addEventListener("click", () => {
            if (state !== this.current) return;
            this.confirmation = new FileOptions(this, state);
            this.confirmation.open();
        });
    }

    renderFrame(page, enabled) {
        const frame = this.frame = this.contentEl.createEl("iframe", {
            attr: { title: this.file.name, referrerpolicy: "no-referrer", sandbox: enabled ? "allow-scripts" : "" }
        });
        const ticket = enabled ? randomUUID() : null;
        const state = this.current;
        if (enabled) {
            const host = frame.ownerDocument.defaultView;
            const connect = event => {
                if (this.current !== state || event.origin !== "null" || !event.source ||
                    event.source !== frame.contentWindow?.[0] || event.data?.ticket !== ticket ||
                    event.ports.length !== 1) return;
                this.disconnect();
                this.port = event.ports[0];
                this.port.onmessage = message => {
                    if (state !== this.current || this.file?.path !== state.path) return;
                    if (message.data === null) {
                        this.showSection();
                    } else if (typeof message.data === "string" && message.data.length <= 4096) {
                        void this.openLink(state, message.data);
                    }
                };
            };
            this.disconnect = () => host.removeEventListener("message", connect);
            host.addEventListener("message", connect);
        } else {
            frame.addEventListener("load", () => {
                if (this.frame !== frame) return;
                this.staticReady = true;
                this.showSection();
            }, { once: true });
        }
        const hashes = state.options.data ? state.info.hashes : null;
        frame.srcdoc = previewDocument(page.html, enabled, ticket, hashes);
    }

    async openLink(state, href) {
        if (!state.enabled || state.pending) return;
        const declared = state.info.links.has(href);
        const url = declared && state.options.web && webTarget(href);
        const note = state.options.notes && noteTarget(href, state.path, this.app.vault.getName());
        if (!url && (!note || (!declared && (note.subpath || !state.info.notePaths?.has(note.path))))) {
            new Notice(label("Link blocked. Check file settings and the destination.", "未打开链接，请检查文件设置和链接目标。"));
            return;
        }
        try {
            const page = await this.plugin.readPage(this.file);
            if (state !== this.current || state.pending || state.path !== this.file.path ||
                state.version !== page.version) return;
            const grant = this.plugin.grant(state.path);
            if (!grant || !this.plugin.matches(grant, page, state.info)) return;
            if (note && grant.notes) {
                if (!declared && grant.version !== page.version) {
                    new Notice(label("Review the updated data and save file settings again.", "数据已更新，请核对后重新保存文件设置。"));
                    return;
                }
                const target = this.app.vault.getFileByPath(note.path);
                if (target?.extension.toLowerCase() !== "md") {
                    new Notice(label("Note not found.", "未找到这篇笔记。"));
                    return;
                }
                await this.app.workspace.getLeaf("tab").openFile(target, { eState: { subpath: note.subpath } });
            } else if (url && grant.web) {
                const leaf = this.app.workspace.getLeaf("tab");
                try {
                    await leaf.setViewState({ type: "webviewer", state: { url }, active: true });
                    // A real Web viewer starts in blank mode before the URL loads.
                    // With the core plugin disabled the placeholder has no mode.
                    if (leaf.view.getViewType() !== "webviewer" || !leaf.getViewState().state?.mode) {
                        throw new Error("Web viewer unavailable");
                    }
                } catch (error) {
                    if (leaf.getViewState().type === "webviewer" || leaf.getViewState().type === "empty") leaf.detach();
                    new Notice(label("Could not open link. Enable the Web viewer core plugin.", "网页没有打开，请启用核心插件“网页浏览器”。"));
                    console.error("Could not open Web viewer", error);
                }
            }
        } catch (error) {
            new Notice(label("Could not open this link.", "链接打开失败。"));
            console.error("Could not open HTML link", error);
        }
    }
}

class HtmlScriptPreview extends Plugin {
    onload() {
        this.registerView(this.manifest.id, leaf => new HtmlPreview(leaf, this));
        this.registerExtensions(["html", "htm"], this.manifest.id);
        this.registerEvent(this.app.vault.on("modify", file => {
            if (/\.html?$/i.test(file.path)) void this.modified(file);
        }));
        this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.forgetMoved(file, oldPath)));
        this.registerEvent(this.app.vault.on("delete", file => this.forgetMoved(file, file.path)));
    }

    async readPage(file) {
        const bytes = new Uint8Array(await this.app.vault.readBinary(file));
        const html = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
        return { html, version: digest(bytes) };
    }

    key(path) {
        return this.manifest.id + ".trust." + digest(path);
    }

    grant(path) {
        const saved = this.app.loadLocalStorage(this.key(path));
        // 1.0 stored only the digest. Its grants never acquire new permissions.
        if (typeof saved === "string") return { version: saved };
        if (!saved || typeof saved.version !== "string") return null;
        return {
            version: saved.version, notes: saved.notes === true, web: saved.web === true,
            template: typeof saved.template === "string" ? saved.template : null
        };
    }

    savedVersion(path) {
        return this.grant(path)?.version;
    }

    matches(grant, page, info) {
        if (grant.template) return info?.template === grant.template;
        return grant.version === page.version;
    }

    remember(path, grant) {
        this.app.saveLocalStorage(this.key(path), grant);
    }

    paused(path) {
        return this.app.loadLocalStorage(this.key(path) + ".paused") === true;
    }

    setPaused(path, paused) {
        this.app.saveLocalStorage(this.key(path) + ".paused", paused ? true : null);
    }

    views(file) {
        return this.app.workspace.getLeavesOfType(this.manifest.id)
            .map(leaf => leaf.view)
            .filter(view => view instanceof HtmlPreview && view.file === file);
    }

    refreshOthers(file, except, background = false) {
        for (const view of this.views(file)) {
            if (view !== except) void view.refresh(file, null, background);
        }
    }

    revoke(file) {
        const views = this.views(file);
        for (const view of views) view.clearPreview();
        try {
            this.remember(file.path, null);
            this.refreshOthers(file);
        } catch (error) {
            new Notice(label("Preview stopped. Could not save revocation.", "已停止预览，撤销设置保存失败。"));
            console.error("Could not revoke HTML scripts", error);
        }
    }

    async modified(file) {
        if (this.views(file).length) {
            this.refreshOthers(file, null, true);
            return;
        }
        const path = file.path;
        const saved = this.grant(path);
        if (!saved) return;
        try {
            const page = await this.readPage(file);
            if (file.path !== path || this.savedVersion(path) !== saved.version) return;
            const info = saved.template ? inspectPage(page.html, activeDocument) : null;
            if (!this.matches(saved, page, info)) this.remember(path, null);
        } catch (error) {
            this.remember(path, null);
            console.error("Could not verify changed HTML file", error);
        }
    }

    forgetMoved(file, oldPath) {
        if (file instanceof TFolder) {
            for (const child of file.children) this.forgetMoved(child, oldPath + "/" + child.name);
            return;
        }
        if (/\.html?$/i.test(oldPath)) {
            for (const view of this.views(file)) view.clearPreview();
            this.remember(oldPath, null);
            this.setPaused(oldPath, false);
        }
        if (file.path !== oldPath && /\.html?$/i.test(file.path)) {
            this.setPaused(file.path, false);
            this.revoke(file);
        }
    }
}

module.exports = HtmlScriptPreview;
