const { FileView, Modal, Notice, Plugin, Setting, TFolder, getLanguage } = require("obsidian");
const { createHash } = require("crypto");

function digest(value) {
    return createHash("sha256").update(value).digest("hex");
}

function label(english, chinese) {
    return getLanguage().startsWith("zh") ? chinese : english;
}

function previewDocument(html, enabled) {
    // The outer document sets policy for its child, including navigations of
    // the child itself. Neither frame shares the application's origin.
    const sandbox = enabled ? "allow-scripts" : "";
    const policy = [
        "default-src 'none'", "base-uri 'none'", "form-action 'none'",
        "frame-src 'none'", "connect-src 'none'", "worker-src 'none'",
        "img-src data:", "font-src data:", "media-src data:", "style-src 'unsafe-inline'",
        enabled ? "script-src 'unsafe-inline'" : "script-src 'none'"
    ].join("; ");
    const source = html.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    return '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
        '<meta name="referrer" content="no-referrer">' +
        '<style>body{margin:0}iframe{display:block;border:0;width:100%;height:100vh}</style>' +
        '<iframe title="HTML" referrerpolicy="no-referrer" sandbox="' + sandbox +
        '" srcdoc="' + source + '"></iframe>';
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
        this.current = null;
        this.contentEl.empty();
    }

    async onUnloadFile() {
        this.clearPreview();
    }

    async onClose() {
        this.clearPreview();
        await super.onClose();
    }

    async refresh(file, approval) {
        const path = file.path;
        let generation = ++this.generation;
        try {
            const page = await this.plugin.readPage(file);
            if (generation !== this.generation || file.path !== path || this.file !== file) return;
            const saved = this.plugin.savedVersion(path);
            const changed = Boolean(saved && saved !== page.version);
            if (changed) this.plugin.remember(path, null);

            if (approval) {
                if (approval.path === path && approval.version === page.version) {
                    this.plugin.remember(path, page.version);
                    this.plugin.refreshOthers(file, this);
                } else {
                    new Notice(label("File changed. Review it again.", "文件已变更，请重新核对。"));
                }
            }
            const enabled = this.plugin.savedVersion(path) === page.version;
            if (this.current?.path === path && this.current.version === page.version &&
                this.current.enabled === enabled) return;
            this.clearPreview();
            generation = this.generation;
            this.current = { path, version: page.version, enabled };
            this.renderToolbar(changed);
            this.renderFrame(page, enabled);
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
        const toolbar = this.contentEl.createDiv({ cls: "html-script-toolbar" });
        let message = label("Scripts off by default", "默认关闭网页脚本");
        if (changed) message = label("File changed. Review again.", "文件已变更，请重新确认");
        if (state.enabled) message = label("Trusted for this version", "已信任当前版本");
        const status = toolbar.createSpan({ cls: "html-script-status", text: message });
        if (state.enabled) status.addClass("html-script-on");
        const title = label("Run scripts", "运行脚本");
        toolbar.createSpan({ text: title });
        const toggle = toolbar.createEl("button", {
            cls: "html-script-switch",
            attr: { type: "button", role: "switch", "aria-checked": String(state.enabled), "aria-label": title }
        });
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
    }

    renderFrame(page, enabled) {
        const frame = this.contentEl.createEl("iframe", {
            attr: { title: this.file.name, referrerpolicy: "no-referrer", sandbox: enabled ? "allow-scripts" : "" }
        });
        frame.srcdoc = previewDocument(page.html, enabled);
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
        return { html: new TextDecoder().decode(bytes), version: digest(bytes) };
    }

    key(path) {
        return this.manifest.id + ".trust." + digest(path);
    }

    savedVersion(path) {
        return this.app.loadLocalStorage(this.key(path));
    }

    remember(path, version) {
        this.app.saveLocalStorage(this.key(path), version);
    }

    views(file) {
        return this.app.workspace.getLeavesOfType(this.manifest.id)
            .map(leaf => leaf.view)
            .filter(view => view instanceof HtmlPreview && view.file === file);
    }

    refreshOthers(file, except) {
        for (const view of this.views(file)) {
            if (view !== except) void view.refresh(file);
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
            this.refreshOthers(file);
            return;
        }
        // A change while the preview is closed also invalidates prior consent.
        const path = file.path;
        const saved = this.savedVersion(path);
        if (!saved) return;
        try {
            const page = await this.readPage(file);
            if (file.path === path && page.version !== saved && this.savedVersion(path) === saved) {
                this.remember(path, null);
            }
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
        }
        if (file.path !== oldPath && /\.html?$/i.test(file.path)) this.revoke(file);
    }
}

module.exports = HtmlScriptPreview;
