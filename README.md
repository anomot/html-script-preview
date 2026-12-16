# HTML Script Preview

Preview a self-contained `.html` or `.htm` file in an Obsidian desktop tab. Scripts start off. Turn them on for the version you reviewed. If someone replaces the file at the same path, the new bytes need fresh approval.

![Review the vault-relative path before enabling inline scripts](./screenshots/confirm.png)

## Try it

1. Save [the sample counter](./examples/counter.html) in your vault and open it. The button starts disabled.
2. Review the file in a text editor. Turn on **Run scripts** above the preview and select **Trust and enable**. Click **Add one**.
3. Reopen the file. Scripts still run. The counter itself starts over with each page load.
4. Edit the HTML and save it, or move it to another folder. Scripts start off again. A file with the same name in another folder has its own decision.
5. To revoke access, switch **Run scripts** off. This stops the preview in all its open tabs and forgets the grant.

![The counter with scripts enabled for this version](./screenshots/enabled.png)

## Install

Use Obsidian desktop 1.15.0 or newer. For manual installation, download **main.js**, **styles.css** and **manifest.json** from the [same release](https://github.com/anomot/html-script-preview/releases/latest). Place them together in `<vault>/.obsidian/plugins/html-script-preview/`, reload Obsidian and enable **HTML Script Preview** under **Community plugins**.

If files are hidden, check **Files and links → Show all file types**. Only one active viewer can register the HTML extensions. Disable any other handler for these extensions before enabling this one.

## Scope and security

- Use UTF-8 documents with embedded styles, inline scripts and data URLs for media. Relative resources, scripts from a CDN, external links, storage-dependent apps, forms and remote data requests are unsupported. A blocked navigation can leave the frame blank. Reopen the file to reset it.
- Approval is local to this device and vault. Obsidian's per-vault local storage holds SHA-256 digests of the full relative path and raw file bytes. The preview reads the bytes again at confirmation. It does not write to your HTML or put approvals in a synced plugin settings file.
- The plugin clears approval on observed edits that change the bytes, moves and deletions. Replacing a file with identical bytes at the same path while Obsidian is closed is indistinguishable from reopening it.
- Nested sandboxed frames receive only the script permission when approved. The page has an opaque origin. There is no plugin message bridge, file API or Obsidian API exposed to the page. The outer content security policy restricts child navigation, script sources, media and network requests.
- The plugin uses no remote service, telemetry, external file access, account or payment. Browser restrictions are defense in depth. They cannot guarantee that arbitrary code is harmless or fully offline. Scripts can read page input, present misleading controls or exhaust resources. Review files before approving them. Keep secrets out of previews.

## Build and verify

Use Node.js 20 or later. There are no third-party dependencies.

```sh
npm ci
npm test
npm run build
```

The build copies `src/plugin.js` and `src/styles.css` byte for byte to `main.js` and `styles.css`. The tests use a small in-memory host. For desktop testing, follow the counter steps above, then check a second tab, plugin reload and a second file with the same name.

## 中文使用说明

在 Obsidian 桌面版中打开自包含的 HTML 或 HTM 文件。网页脚本默认关闭。查看源码、确认可信后，点击预览上方的「运行脚本」，再选「信任并启用」。关闭开关会撤销授权，并停止这个文件所有已打开标签页里的脚本。

授权只对本机、当前库、完整路径和这一版文件生效。改名、移动或内容变化后需要重新确认。页面需自带脚本和样式，不支持引用旁边的文件、在线资源或依赖浏览器存储的应用。沙盒有局限，请勿在预览中输入敏感信息。

## License

[MIT](./LICENSE)
