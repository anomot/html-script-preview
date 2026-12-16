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
        module: {}, TextDecoder, console,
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
    return { plugin, events, storage, open, previewDocument: sandbox.previewDocument };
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
