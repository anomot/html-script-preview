# HTML Script Preview

Open a self-contained `.html` or `.htm` file in an Obsidian desktop tab. Scripts start off. Review the file and approve one version. You can follow section links without running scripts.

[中文使用说明](#中文使用说明) · [Install](#install) · [1.1.1 release](https://github.com/anomot/html-script-preview/releases/tag/1.1.1)

## Fixed in 1.1.1

A page can now build a note link after it loads. Enable scripts and **Open Markdown links**, then click the link yourself. The approved HTML must contain the full vault path, such as `Reading/Guide.md`, as a string value in an embedded `<script type="application/json">` block. The note must already exist. Generated links open the note without a heading. After a JSON-only update, review the data and save **File settings** again. HTTPS destinations still require an original HTML anchor.

## What's new in 1.1.0

| What you can do | How to use it | Default |
| --- | --- | --- |
| Jump to a section | Follow `[Activity](./sections.html#activity)` from a note or `#activity` within the HTML page. | Works with scripts off |
| Pause updates | Turn off **Refresh on save** in **File settings**. Click **Refresh** when you want the latest copy. | Automatic refresh on |
| Return to a note | Allow **Open Markdown links** to follow an original link such as `Guide.md#Instructions` in this vault. | Off |
| Visit a website | Allow **Open HTTPS links in Web viewer**. Clicking an eligible link contacts that website. | Off |
| Keep approval when only data changes | Turn on **Allow JSON data changes** for trusted embedded JSON. Changes to scripts or markup still require approval. | Off |

**Upgrading from 1.0** keeps existing approvals on this device. No new permissions are granted. [Try the linked note and page](#link-a-note-and-a-page) to see the new settings.

![Review the vault-relative path before enabling inline scripts](./screenshots/confirm.png)

## Try it

1. Save [the sample counter](./examples/counter.html) in your vault and open it. The button starts disabled.
2. Review the file in a text editor. Turn on **Run scripts** above the preview and select **Trust and enable**. Click **Add one**.
3. Reopen the file. Scripts still run. The counter itself starts over with each page load.
4. Edit the HTML and save it, or move it to another folder. Scripts start off again. A file with the same name in another folder has its own decision.
5. To revoke access, switch **Run scripts** off. This stops the preview in all its open tabs and forgets the grant.

![The counter with scripts enabled for this version](./screenshots/enabled.png)

## Link a note and a page

Save [Guide.md](./examples/Guide.md) and [sections.html](./examples/sections.html) in the same folder. In the note, follow [the activity link](./examples/sections.html#activity) to jump to the element with `id="activity"`. The Markdown syntax is `[Activity](./sections.html#activity)`. Ordinary `#start` links within the page work too.

Select **File settings** above the preview. Changes apply only to the current file in this vault on this device.

![File settings showing automatic refresh on and the three optional permissions off](./screenshots/file-settings.png)

- **Refresh on save** starts on. Turn it off to keep the displayed copy while the file changes. Select **Refresh** for the latest content. The plugin still checks for changes and stops unapproved scripts while paused.
- **Open Markdown links** allows a click on an existing note such as `Guide.md#Instructions` or `/Reading/Guide.md`. Relative paths start in the HTML file’s folder. Standard `obsidian://open?file=Reading%2FGuide` links can point to this vault. The plugin cannot create a missing note or dispatch a command from a link.
- **Open HTTPS links in Web viewer** opens a website in a new tab. Enable the **Web viewer** core plugin first. There is no fallback to a system browser. Direct IP addresses, credentials in URLs and unqualified host names are rejected.
- **Allow JSON data changes** appears for eligible pages. In the example, edit only the prompt in the `<script type="application/json">` block. With this option on, the prompt updates without asking you to approve the same code again. Leave this off unless you trust both the code and future data.

The last three settings are available after script approval and start off. Choose **Save** to apply them. Turning off scripts also revokes all three permissions. Approvals from 1.0 keep their original scope.

## Install

Use Obsidian desktop 1.15.0 or newer. Open [the community directory](https://community.obsidian.md/plugins/html-script-preview) or search for **HTML Script Preview** in **Settings → Community plugins → Browse**, then install and enable it. For manual installation, download **main.js**, **styles.css** and **manifest.json** from the [same release](https://github.com/anomot/html-script-preview/releases/latest). Place them together in `<vault>/.obsidian/plugins/html-script-preview/`, reload Obsidian and enable **HTML Script Preview** under **Community plugins**.

If files are hidden, check **Files and links → Show all file types**. Only one active viewer can register the HTML extensions. Disable any other handler for these extensions before enabling this one.

## Scope and security

- Use UTF-8 documents with embedded styles, inline scripts and data URLs for media. Linked assets on disk, scripts from a CDN, storage-dependent apps, forms and remote data requests are unsupported. A blocked navigation can leave the frame blank. Reopen the file to reset it.
- Approval is local to this device and vault. Obsidian's per-vault local storage holds SHA-256 digests of the full relative path and raw file bytes. The preview reads the bytes again at confirmation. It does not write to your HTML or put approvals in a synced plugin settings file.
- By default, observed edits that change any bytes clear approval. Observed moves and deletions clear it as well. An identical replacement at the same path while the app is closed is indistinguishable from reopening the original.
- The optional JSON rule compares the rest of the source byte for byte and restricts executable scripts by SHA-256 hashes. Use valid JSON in inline HTML script elements with a quoted `type="application/json"`. Encode a literal `<` as `\u003c`. Changes to markup or executable scripts require fresh approval. Inline event attributes such as `onclick` are disabled in this mode. Use event listeners and render data as text.
- Both frames remain sandboxed with an opaque origin. The preview grants no file API or Obsidian API. A small navigation helper handles sections and native clicks on links. The plugin checks the allowed destinations, file version and permissions before opening a tab. It never sends note contents or website responses back to the page.
- **Network use** — Enabling HTTPS links lets the core Web viewer contact a site you choose by clicking a link. That site can receive the full destination URL and normal browser requests. Check destinations before clicking. The plugin has no backend, analytics, account, payment or file access outside your vault.
- Browser restrictions are defense in depth. They cannot guarantee that arbitrary code is harmless or fully offline. Scripts can read what you type on the page, present misleading controls or exhaust resources. Keep secrets out of previews.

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

授权保存在本机，按库、完整路径和文件内容区分。默认情况下，改名、移动或内容变化后需要重新确认。从 1.0 升级会保留原来的脚本授权，新增权限全部默认关闭。

### 1.1.1 修复动态笔记链接

页面加载后生成的笔记链接也能用了。开启脚本和「打开同库笔记」后，亲自点击链接即可打开已有笔记。受信任的 HTML 必须在内嵌的 `<script type="application/json">` 中用字符串值列出完整库内路径，例如 `Reading/Guide.md`。动态链接不支持指定小节。仅更新 JSON 后，请核对数据并重新保存「文件设置」。HTTPS 链接仍需写在原始 HTML 的链接标签中。

### 1.1.0 新增功能

把 [练习笔记 Guide.md](./examples/Guide.md) 和 [练习页 sections.html](./examples/sections.html) 放在同一目录，就能试用下面的功能。

1. **跳到指定分区**。在笔记里写下 `[练习](./sections.html#activity)`。点「练习」就能直接跳到 HTML 中 `id="activity"` 的位置。页内目录和返回链接也能用。这些操作都不需要开启脚本。
2. **暂停和手动刷新**。点「文件设置」，关闭「保存后自动刷新」并保存。文件更新后，点「刷新」再看新内容。暂停期间仍会检查脚本是否变化。
3. **返回同库笔记**。信任脚本后，单独开启「打开同库笔记」。点击页面原文中的 `Guide.md#Instructions` 可以回到已有笔记的指定小节。插件不会创建缺失的笔记。
4. **在内置浏览器打开网页**。先启用 Obsidian 的网页浏览器核心插件，再为当前文件开启 HTTPS 链接。点击原文中的链接会访问对应网站。
5. **只更新 JSON 数据**。符合条件的页面会显示「允许仅更新 JSON 数据」。开启后，试着只改练习页中 `<script type="application/json">` 里的提示文字。数据会更新，脚本和页面结构变化仍需重新授权。

链接和数据选项都在预览上方的「文件设置」里，点「保存」生效。只在确定程序和后续数据都可信时开启 JSON 更新。该模式会禁用 `onclick` 等行内事件属性。页面需自带脚本和样式。请勿在预览中输入敏感信息。

## License

[MIT](./LICENSE)
