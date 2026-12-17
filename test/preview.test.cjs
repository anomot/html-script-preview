const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const manifest = require("../manifest.json");

class TFolder {}
class FileView {
    constructor(leaf) {
        this.app = leaf.app;
        this.contentEl = { empty() {} };
        assert.equal(this.getViewType(), manifest.id);
    }
}

function setup() {
    const storage = new Map();
    const events = new Map();
    const leaves = [];
    const source = readFileSync("src/plugin.js", "utf8");
    const sandbox = {
        module: {}, TextDecoder, URL, console,
        require(name) {
            if (name === "crypto") return require("node:crypto");
            assert.equal(name, "obsidian");
            return { Plugin: class {}, FileView, Modal: class {}, TFolder, Notice: class {}, getLanguage: () => "en" };
        }
    };
    vm.runInNewContext(source, sandbox);
    const plugin = new sandbox.module.exports();
    plugin.manifest = manifest;
    plugin.app = {
        loadLocalStorage: key => storage.get(key),
        saveLocalStorage: (key, value) => value === null ? storage.delete(key) : storage.set(key, value),
        workspace: { getLeavesOfType: () => leaves },
        vault: {
            readBinary: file => Promise.resolve(Buffer.from(file.html)),
            on: (event, fn) => events.set(event, fn)
        }
    };
    plugin.registerView = (id, create) => { plugin.create = create; };
    plugin.registerEvent = () => {};
    plugin.registerExtensions = extensions => assert.equal(extensions.join(","), "html,htm");
    plugin.onload();
    async function open(file) {
        const leaf = { app: plugin.app };
        const view = leaf.view = plugin.create(leaf);
        leaves.push(leaf);
        view.renderToolbar = () => {};
        view.renderFrame = () => {};
        view.file = file;
        await view.onLoadFile(file);
        return view;
    }
    return { plugin, events, storage, open, previewDocument: sandbox.previewDocument,
        inspectPage: sandbox.inspectPage, noteTarget: sandbox.noteTarget, webTarget: sandbox.webTarget };
}

test("approval requires matching raw bytes and the full path", async () => {
    const { open, storage } = setup();
    const file = { path: "one/test.htm", html: "example" };
    const view = await open(file);
    assert.equal(view.current.enabled, false);
    await view.refresh(file, view.current);
    assert.equal(view.current.enabled, true);
    assert.equal((await open({ ...file })).current.enabled, true);
    assert.equal((await open({ ...file, path: "two/test.htm" })).current.enabled, false);
    assert.equal([...storage.keys()][0].includes(file.path), false);
    file.html = "\uFEFFexample";
    await view.refresh(file);
    assert.equal(view.current.enabled, false);
    assert.equal(storage.size, 0);
});

test("a stale confirmation cannot authorize replaced bytes", async () => {
    const { open, storage } = setup();
    const file = { path: "test.html", html: "first" };
    const view = await open(file);
    const approval = view.current;
    file.html = "second";
    await view.refresh(file, approval);
    assert.equal(view.current.enabled, false);
    assert.equal(storage.size, 0);
});

test("revocation clears all open previews and invalidates pending approvals", async () => {
    const { open, plugin, storage } = setup();
    const file = { path: "test.html", html: "demo" };
    const view = await open(file);
    const second = await open(file);
    const pending = second.refresh(file, second.current);
    plugin.revoke(file);
    await pending;
    assert.equal(storage.size, 0);
    assert.ok(!view.current?.enabled && !second.current?.enabled);
});

test("delete and change of extension stop the frame and cancel pending reads", async () => {
    for (const event of ["delete", "rename"]) {
        const { open, events, storage } = setup();
        const file = { path: "test.html", html: "demo" };
        const view = await open(file);
        await view.refresh(file, view.current);
        const pending = view.refresh(file);
        if (event === "rename") file.path = "test.txt";
        events.get(event)(file, "test.html");
        await pending;
        assert.equal(view.current, null);
        assert.equal(storage.size, 0);
    }
});

test("folder moves revoke the old and destination paths", async () => {
    const { plugin, events, storage } = setup();
    const folder = new TFolder();
    folder.children = [{ name: "x.html", path: "new/x.html" }];
    plugin.remember("old/x.html", "old");
    plugin.remember("new/x.html", "new");
    events.get("rename")(folder, "old");
    assert.equal(storage.size, 0);
});

test("the inner document stays in its attribute and receives no origin grant", () => {
    const { previewDocument } = setup();
    const source = '"><iframe src="example">&quot;';
    for (const enabled of [false, true]) {
        const doc = previewDocument(source, enabled);
        assert.ok(doc.includes('srcdoc="&quot;><iframe src=&quot;example&quot;>&amp;quot;"'));
        assert.ok(doc.includes(enabled ? 'sandbox="allow-scripts"' : 'sandbox=""'));
        assert.ok(!doc.includes("allow-same-origin"));
        assert.match(doc, /frame-src 'none'/);
        assert.match(doc, /connect-src 'none'/);
    }
});

test("1.0 grants load without any link or data permissions", async () => {
    const { plugin, open } = setup();
    const file = { path: "demo.html", html: "demo" };
    const page = await plugin.readPage(file);
    plugin.remember(file.path, page.version);
    const view = await open(file);
    assert.equal(view.current.enabled, true);
    assert.deepEqual({ ...view.current.options }, { auto: true, notes: false, web: false, data: false });
});

test("only HTTPS website links are eligible", () => {
    const { webTarget } = setup();
    assert.equal(webTarget("https://example.com/t?a=1#intro"), "https://example.com/t?a=1#intro");
    for (const href of [
        "http://example.com", "https:///example.com", "//example.com", "file:///sample",
        "https://localhost", "https://test.local", "https://127.0.0.1", "https://[::1]",
        "https://intranet", "javascript:void(0)", "https://user@example.com",
        "https://example.com\\@other.example", "https://example.com\n", "obsidian://open?file=A.md"
    ]) assert.equal(webTarget(href), null, href);
});

test("note links resolve inside this vault only", () => {
    const { noteTarget } = setup();
    const resolve = href => noteTarget(href, "guide/lesson/page.html", "Books");
    assert.deepEqual({ ...resolve("../One%20page.md#Part%201") }, { path: "guide/One page.md", subpath: "#Part 1" });
    assert.equal(resolve("/Folder/Two.md").path, "Folder/Two.md");
    assert.equal(resolve("Three.md").path, "guide/lesson/Three.md");
    assert.deepEqual({ ...resolve("obsidian://open?vault=Books&file=Folder%2FOne%23Intro") },
        { path: "Folder/One.md", subpath: "#Intro" });
    assert.equal(resolve("obsidian://open?file=Four.md").path, "Four.md");
    for (const href of [
        "obsidian://open?vault=Other&file=A.md", "obsidian://open?file=A.md&file=B.md",
        "obsidian://open?file=A.md&command=other", "obsidian://open?path=A.md",
        "obsidian://open?file=.hidden%2FA.md", "obsidian://new?file=A.md",
        "../../../outside.md", "%2f%2fother/Note.md", "/../note.md", "file:///note.md",
        "//example.com/note.md", "https://example.com/note.md", "note.md?x", "note.pdf",
        "obsidian://open?file=Data.html", "obsidian://open?file=..%2FOutside.md", "bad%2.md"
    ]) assert.equal(resolve(href), null, href);
});

test("pause is local to the path, keeps the old display and still revokes changed scripts", async () => {
    const { plugin, open, events } = setup();
    const file = { path: "a/page.html", html: "one" };
    const view = await open(file);
    await view.refresh(file, view.current);
    plugin.setPaused(file.path, true);
    assert.equal(plugin.paused("b/page.html"), false);
    file.html = "two";
    await view.refresh(file, null, true);
    assert.equal(view.current.pending, true);
    assert.equal(view.current.enabled, false);
    assert.equal(view.current.page.html, "one");
    assert.equal(plugin.grant(file.path), null);
    await view.refresh(file);
    assert.equal(view.current.page.html, "two");
    assert.equal(view.current.pending, false);
    assert.equal(view.current.options.auto, false);
    const path = file.path;
    file.path = "a/new.html";
    events.get("rename")(file, path);
    assert.equal(plugin.paused(path), false);
    assert.equal(plugin.paused(file.path), false);
});

test("a data exception requires an explicit matching template", () => {
    const { plugin, previewDocument } = setup();
    const page = { version: "new" };
    const info = { template: "same" };
    assert.equal(plugin.matches({ version: "old" }, page, info), false);
    assert.equal(plugin.matches({ version: "old", template: "same" }, page, info), true);
    assert.equal(plugin.matches({ version: "old", template: "other" }, page, info), false);
    assert.equal(plugin.matches({ version: "old", template: "same" }, page, {}), false);
    assert.equal(plugin.matches({ version: "new", template: "same" }, page, {}), false);
    const doc = previewDocument("<p>Reading</p>", true, "test", []);
    assert.match(doc, /script-src 'sha256-/);
    assert.doesNotMatch(doc, /script-src 'unsafe-inline'/);
});

test("opening notes requires declared links, enabled permissions and current bytes", async () => {
    const { plugin, open } = setup();
    const file = { path: "page.html", html: "one" };
    const view = await open(file);
    const page = await plugin.readPage(file);
    const opened = [];
    plugin.app.vault.getName = () => "Books";
    plugin.app.vault.getFileByPath = path => ({ path, extension: "md" });
    plugin.app.workspace.getLeaf = () => ({ openFile: (target, state) => opened.push([target.path, state.eState.subpath]) });
    plugin.remember(file.path, { version: page.version, notes: true });
    await view.refresh(file);
    const state = view.current;
    state.info.links = new Set(["Guide.md#First"]);
    await view.openLink(state, "Other.md");
    assert.equal(opened.length, 0);
    await view.openLink(state, "Guide.md#First");
    assert.deepEqual(opened, [["Guide.md", "#First"]]);
    plugin.remember(file.path, page.version);
    await view.openLink(state, "Guide.md#First");
    plugin.remember(file.path, { version: page.version, notes: true });
    file.html = "replacement";
    await view.openLink(state, "Guide.md#First");
    assert.equal(opened.length, 1);
});

test("static anchors resolve inside srcdoc with every script disabled", () => {
    const { previewDocument } = setup();
    const doc = previewDocument('<a href="#start">Start</a>', false);
    assert.ok(doc.includes('base href=&quot;about:srcdoc&quot;'));
    assert.match(doc, /script-src 'none'/);
    assert.match(doc, /frame-src 'none'/);
    assert.doesNotMatch(doc, /allow-scripts|allow-same-origin|MessageChannel/);
});

test("generated links require a full JSON note path and exact approval", async () => {
    const { plugin, open } = setup();
    const path = "Reading/第一课 1.md";
    const file = { path: "page.html", html: '<script type="application/json">[{"item":"' + path + '"}]</script>' };
    const view = await open(file);
    const { version } = await plugin.readPage(file);
    const opened = [];
    plugin.app.vault.getName = () => "Books";
    plugin.app.vault.getFileByPath = name => name === path ? { path, extension: "md" } : null;
    plugin.app.workspace.getLeaf = () => ({
        openFile: target => opened.push(target.path),
        setViewState: () => opened.push("web")
    });
    plugin.remember(file.path, { version, notes: true, web: true });
    await view.refresh(file);
    const state = view.current;
    state.info = { links: new Set(), notePaths: new Set([path, "Missing.md"]), template: "same" };
    const href = "obsidian://open?vault=Books&file=" + encodeURIComponent(path);
    await view.openLink(state, href);
    assert.deepEqual(opened, [path]);
    for (const blocked of [href.replace("Books", "Other"), href + "#Other", "Missing.md", "https://example.org/"]) {
        await view.openLink(state, blocked);
    }
    state.info.notePaths.clear();
    await view.openLink(state, href);
    state.info.notePaths.add(path);
    plugin.remember(file.path, { version: "earlier", notes: true, template: "same" });
    await view.openLink(state, href);
    plugin.remember(file.path, { version, notes: false });
    await view.openLink(state, href);
    plugin.remember(file.path, { version, notes: true });
    file.html += "changed";
    await view.openLink(state, href);
    assert.deepEqual(opened, [path]);
});

test("unrelated replacement characters preserve exact paths but prevent template trust", () => {
    const { inspectPage } = setup();
    const range = {
        selectNodeContents() {},
        createContextualFragment(html) {
            const script = {
                namespaceURI: "http://www.w3.org/1999/xhtml",
                getAttribute: () => "application/json",
                hasAttribute: () => false,
                textContent: html.slice(html.indexOf(">") + 1, html.lastIndexOf("<"))
            };
            return { querySelectorAll: selector => selector === "script" ? [script] : [] };
        }
    };
    const doc = { implementation: { createHTMLDocument: () => ({ createRange: () => range }) } };
    const html = '<script type="application/json">[{"path":"Reading/Guide.md","bad":"\ufffd.md","Key.md":"text"}]</script>';
    const info = inspectPage(html, doc);
    assert.deepEqual([...info.notePaths], ["Reading/Guide.md"]);
    assert.equal(info.template, null);
    assert.equal(inspectPage(html.replace("[", "[invalid"), doc).notePaths, undefined);
});
