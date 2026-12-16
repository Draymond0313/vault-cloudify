"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => VaultCloudifyPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var import_child_process = require("child_process");
var import_crypto = require("crypto");
var import_fs = require("fs");
var os = __toESM(require("os"), 1);
var path = __toESM(require("path"), 1);

// src/links.ts
var IMAGE_EXTENSIONS = /* @__PURE__ */ new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "bmp",
  "svg",
  "webp",
  "ico",
  "tiff",
  "tif",
  "avif",
  "heic",
  "heif"
]);
function isImagePath(path2) {
  const match = /\.([^./]+)$/.exec(path2);
  return !!match && IMAGE_EXTENSIONS.has(match[1].toLowerCase());
}
function findFencedCodeRanges(content) {
  const ranges = [];
  let lineStart = 0;
  let fenceChar = "";
  let fenceLength = 0;
  let fenceStart = 0;
  let inFence = false;
  while (lineStart <= content.length) {
    let lineEnd = content.indexOf("\n", lineStart);
    if (lineEnd === -1) lineEnd = content.length;
    const line = content.slice(lineStart, lineEnd);
    if (!inFence) {
      const opening = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (opening) {
        inFence = true;
        fenceChar = opening[1][0];
        fenceLength = opening[1].length;
        fenceStart = lineStart;
      }
    } else {
      const closing = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closing && closing[1][0] === fenceChar && closing[1].length >= fenceLength) {
        ranges.push({ start: fenceStart, end: lineEnd });
        inFence = false;
      }
    }
    if (lineEnd === content.length) break;
    lineStart = lineEnd + 1;
  }
  if (inFence) {
    ranges.push({ start: fenceStart, end: content.length });
  }
  return ranges;
}
function findInlineCodeRanges(content, start, end) {
  const ranges = [];
  let i = start;
  while (i < end) {
    if (content[i] !== "`") {
      i++;
      continue;
    }
    let openerLength = 1;
    while (i + openerLength < end && content[i + openerLength] === "`") {
      openerLength++;
    }
    let j = i + openerLength;
    let closerStart = -1;
    while (j < end) {
      if (content[j] !== "`") {
        j++;
        continue;
      }
      let runLength = 1;
      while (j + runLength < end && content[j + runLength] === "`") {
        runLength++;
      }
      if (runLength === openerLength) {
        closerStart = j;
        break;
      }
      j += runLength;
    }
    if (closerStart !== -1) {
      ranges.push({ start: i, end: closerStart + openerLength });
      i = closerStart + openerLength;
    } else {
      i += openerLength;
    }
  }
  return ranges;
}
function findCodeRanges(content) {
  const fenced = findFencedCodeRanges(content);
  const ranges = [...fenced];
  let segmentStart = 0;
  for (const fence of fenced) {
    if (fence.start > segmentStart) {
      ranges.push(...findInlineCodeRanges(content, segmentStart, fence.start));
    }
    segmentStart = fence.end;
  }
  if (segmentStart < content.length) {
    ranges.push(
      ...findInlineCodeRanges(content, segmentStart, content.length)
    );
  }
  return ranges;
}
function isInRanges(position, ranges) {
  return ranges.some(
    (range) => position >= range.start && position < range.end
  );
}
function findHtmlImageReferences(content) {
  const codeRanges = findCodeRanges(content);
  const references = [];
  const tagPattern = /<img\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(content)) !== null) {
    if (isInRanges(match.index, codeRanges)) continue;
    const tag = match[0];
    const attr = /\ssrc\s*=\s*/i.exec(tag);
    if (!attr) continue;
    let valueStartInTag = attr.index + attr[0].length;
    let quote = "";
    if (tag[valueStartInTag] === '"' || tag[valueStartInTag] === "'") {
      quote = tag[valueStartInTag];
      valueStartInTag++;
    }
    const valueStart = valueStartInTag;
    let valueEndInTag;
    if (quote) {
      const close = tag.indexOf(quote, valueStartInTag);
      if (close === -1) continue;
      valueEndInTag = close;
    } else {
      const value = /^[^\s"'=<>`]+/.exec(tag.slice(valueStartInTag));
      if (!value) continue;
      valueEndInTag = valueStartInTag + value[0].length;
    }
    const src = tag.slice(valueStart, valueEndInTag);
    if (!src) continue;
    references.push({
      start: match.index + valueStart,
      end: match.index + valueEndInTag,
      src
    });
  }
  return references;
}
function rewriteWikiReference(original, url) {
  const embed = original.startsWith("![[");
  const start = embed ? 3 : 2;
  const inner = original.slice(start, -2);
  if (!inner.trim()) return null;
  const bar = inner.indexOf("|");
  const target = (bar === -1 ? inner : inner.slice(0, bar)).trim();
  const suffix = bar === -1 ? "" : inner.slice(bar + 1).trim();
  if (!target) return null;
  if (embed) {
    if (!suffix) return `![${target}](${url})`;
    if (/^\d+(?:x\d+)?$/i.test(suffix)) {
      return `![${target}|${suffix}](${url})`;
    }
    return `![${suffix}](${url})`;
  }
  return `[${suffix || target}](${url})`;
}
function rewriteMarkdownReference(original, url) {
  const labelEnd = original.lastIndexOf("](");
  if (labelEnd < 0 || !original.endsWith(")")) return null;
  const destinationStart = labelEnd + 2;
  if (destinationStart >= original.length - 1) return null;
  let destinationEnd;
  if (original[destinationStart] === "<") {
    const close = original.indexOf(">", destinationStart + 1);
    if (close < 0) return null;
    destinationEnd = close + 1;
  } else {
    let depth = 0;
    let i = destinationStart;
    for (; i < original.length - 1; i++) {
      const ch = original[i];
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === "(") {
        depth++;
        continue;
      }
      if (ch === ")") {
        if (depth === 0) break;
        depth--;
        continue;
      }
      if (/\s/.test(ch) && depth === 0) break;
    }
    destinationEnd = i;
  }
  if (destinationEnd <= destinationStart) return null;
  return original.slice(0, destinationStart) + url + original.slice(destinationEnd);
}
function rewriteLinkReference(original, url) {
  if (!original) return null;
  if (original.startsWith("![[") && original.endsWith("]]")) {
    return rewriteWikiReference(original, url);
  }
  if (original.startsWith("[[") && original.endsWith("]]")) {
    return rewriteWikiReference(original, url);
  }
  if ((original.startsWith("![") || original.startsWith("[")) && original.endsWith(")")) {
    return rewriteMarkdownReference(original, url);
  }
  return null;
}
function applyLinkReplacements(content, replacements) {
  if (replacements.length === 0) {
    return { content, applied: 0, conflicts: 0 };
  }
  const conflicts = replacements.filter(
    (item) => item.start < 0 || item.end > content.length || content.slice(item.start, item.end) !== item.original
  ).length;
  if (conflicts > 0) {
    return { content, applied: 0, conflicts };
  }
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let result = content;
  for (const item of sorted) {
    result = result.slice(0, item.start) + item.replacement + result.slice(item.end);
  }
  return { content: result, applied: replacements.length, conflicts: 0 };
}

// src/main.ts
var DEFAULT_SETTINGS = {
  picgoPath: "picgo",
  concurrency: 3,
  skipCached: true,
  cache: {}
};
function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
function stripAnsi(value) {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}
function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}
function execFilePromise(executable, args) {
  return new Promise((resolve, reject) => {
    (0, import_child_process.execFile)(
      executable,
      args,
      {
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
        timeout: 18e4
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stripAnsi(`${stdout}
${stderr}`).trim();
          const wrapped = new Error(
            detail ? `${error.message}
${detail}` : error.message
          );
          wrapped.code = error.code;
          reject(wrapped);
          return;
        }
        resolve({ stdout: stripAnsi(stdout), stderr: stripAnsi(stderr) });
      }
    );
  });
}
async function runPool(tasks, concurrency) {
  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= tasks.length) return;
      await tasks[index]();
    }
  };
  const count = Math.max(1, Math.min(concurrency, tasks.length));
  await Promise.all(Array.from({ length: count }, () => worker()));
}
var CloudifyModal = class extends import_obsidian.Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }
  running = true;
  statusEl;
  progressEl;
  fillEl;
  percentEl;
  detailEl;
  errorsEl;
  actionsEl;
  onOpen() {
    this.modalEl.addClass("vault-cloudify-modal");
    this.modalEl.addClass("mod-running");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "\u4E91\u7AEF\u5316\u56FE\u7247" });
    contentEl.createEl("p", {
      text: "\u53EA\u5904\u7406\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247\uFF1B\u4E0A\u4F20\u6210\u529F\u5E76\u786E\u8BA4\u94FE\u63A5\u66FF\u6362\u540E\uFF0C\u4F1A\u5220\u9664\u8FD9\u4E9B\u672C\u5730\u539F\u56FE\u3002\u672A\u88AB\u5F15\u7528\u7684\u56FE\u7247\u4FDD\u6301\u4E0D\u52A8\u3002",
      cls: "vault-cloudify-detail"
    });
    this.statusEl = contentEl.createEl("p", {
      text: "\u6B63\u5728\u68C0\u67E5\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247\u2026",
      cls: "vault-cloudify-status"
    });
    const row = contentEl.createDiv({ cls: "vault-cloudify-progress-row" });
    this.progressEl = row.createDiv({
      cls: "vault-cloudify-progress",
      attr: {
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-valuenow": "0"
      }
    });
    this.fillEl = this.progressEl.createDiv({ cls: "vault-cloudify-progress-fill" });
    this.percentEl = row.createDiv({ cls: "vault-cloudify-percent", text: "0%" });
    this.detailEl = contentEl.createEl("p", { cls: "vault-cloudify-detail", text: "" });
    this.errorsEl = contentEl.createDiv({ cls: "vault-cloudify-errors" });
    this.errorsEl.hide();
    this.actionsEl = contentEl.createDiv({ cls: "vault-cloudify-actions" });
    void this.run();
  }
  onClose() {
    this.contentEl.empty();
  }
  close() {
    if (this.running) {
      new import_obsidian.Notice("\u6B63\u5728\u4E91\u7AEF\u5316\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210\u540E\u518D\u5173\u95ED\u3002");
      return;
    }
    super.close();
  }
  setProgress(percent) {
    const safe = Math.max(0, Math.min(100, Math.round(percent)));
    this.fillEl.style.width = `${safe}%`;
    this.percentEl.setText(`${safe}%`);
    this.progressEl.setAttribute("aria-valuenow", String(safe));
  }
  renderProgress(progress) {
    if (progress.phase === "uploading") {
      this.statusEl.setText("\u6B63\u5728\u4E0A\u4F20\u5F15\u7528\u56FE\u7247\u2026");
      const percent2 = progress.total === 0 ? 99 : Math.min(99, Math.floor(progress.success / progress.total * 100));
      this.setProgress(percent2);
      const current = progress.current ? ` \xB7 ${progress.current}` : "";
      this.detailEl.setText(
        `\u6210\u529F ${progress.success} / ${progress.total}\uFF0C\u5931\u8D25 ${progress.failed}${current}`
      );
      return;
    }
    if (progress.phase === "updating-links") {
      this.statusEl.setText("\u6B63\u5728\u66F4\u65B0\u6587\u6863\u94FE\u63A5\u2026");
      const percent2 = progress.total === 0 ? 99 : Math.min(
        99,
        Math.floor(progress.success / progress.total * 100)
      );
      this.setProgress(percent2);
      this.detailEl.setText(
        `\u56FE\u7247\u4E0A\u4F20\u6210\u529F ${progress.success} / ${progress.total}\uFF0C\u5931\u8D25 ${progress.failed}`
      );
      return;
    }
    this.statusEl.setText("\u6B63\u5728\u5220\u9664\u5DF2\u4E0A\u4F20\u7684\u672C\u5730\u539F\u56FE\u2026");
    const percent = progress.total === 0 ? 99 : Math.min(
      99,
      Math.floor(progress.success / progress.total * 100)
    );
    this.setProgress(percent);
    this.detailEl.setText(
      `\u5DF2\u5220\u9664 ${progress.deleted} / ${progress.toDelete} \u5F20\uFF1B\u672C\u5730\u539F\u56FE\u4EC5\u5728\u94FE\u63A5\u66FF\u6362\u786E\u8BA4\u540E\u5220\u9664`
    );
  }
  addCloseButton() {
    this.actionsEl.empty();
    const button = this.actionsEl.createEl("button", {
      text: "\u5173\u95ED",
      cls: "mod-cta"
    });
    button.addEventListener("click", () => this.close());
  }
  finish(result) {
    this.running = false;
    this.modalEl.removeClass("mod-running");
    const fullyComplete = result.total === 0 || result.failed.length === 0 && result.deleteFailures.length === 0 && result.kept === 0 && result.deleted === result.total;
    const percent = result.total === 0 ? 100 : Math.floor(result.deleted / result.total * 100);
    this.setProgress(percent);
    const unreferencedNote = result.unreferenced > 0 ? `\u672A\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247 ${result.unreferenced} \u5F20\u4FDD\u6301\u4E0D\u52A8\u3002` : "";
    const errors = [];
    if (result.total === 0) {
      this.statusEl.setText("\u6CA1\u6709\u9700\u8981\u4E91\u7AEF\u5316\u7684\u56FE\u7247");
      this.detailEl.setText(
        result.unreferenced > 0 ? `\u6CA1\u6709\u627E\u5230\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247\uFF1B${unreferencedNote}` : "\u8FD9\u4E2A Vault \u4E2D\u6CA1\u6709\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247\u3002"
      );
    } else if (fullyComplete) {
      this.statusEl.setText("\u4E91\u7AEF\u5316\u5B8C\u6210");
      this.detailEl.setText(
        `\u65B0\u4E0A\u4F20 ${result.uploaded} \u5F20\uFF0C\u8DF3\u8FC7\u5DF2\u4E0A\u4F20 ${result.skippedCached} \u5F20\uFF1B\u5DF2\u66F4\u65B0 ${result.updatedNotes} \u7BC7\u7B14\u8BB0\u4E2D\u7684 ${result.updatedRefs} \u5904\u56FE\u7247\u94FE\u63A5\uFF1B\u5DF2\u5220\u9664\u672C\u5730\u539F\u56FE ${result.deleted} \u5F20\u3002${unreferencedNote}`
      );
    } else {
      const hasUploadFailures = result.failed.length > 0;
      this.statusEl.setText(
        hasUploadFailures ? "\u90E8\u5206\u56FE\u7247\u4E0A\u4F20\u5931\u8D25" : "\u4E91\u7AEF\u5316\u5B8C\u6210\uFF0C\u4F46\u6709\u672C\u5730\u539F\u56FE\u672A\u5220\u9664"
      );
      this.detailEl.setText(
        `\u6210\u529F\u4E0A\u4F20 ${result.success} / ${result.total} \u5F20\uFF1B\u5DF2\u66F4\u65B0 ${result.updatedNotes} \u7BC7\u7B14\u8BB0\u4E2D\u7684 ${result.updatedRefs} \u5904\u94FE\u63A5\uFF1B\u5DF2\u5220\u9664\u672C\u5730\u539F\u56FE ${result.deleted} \u5F20\u3002${unreferencedNote}`
      );
      if (hasUploadFailures) {
        errors.push(
          ...result.failed.slice(0, 12).map((item) => `\u4E0A\u4F20\u5931\u8D25\uFF1A${item.path}
${item.error}`)
        );
        if (result.failed.length > 12) {
          errors.push(`\u2026\u4EE5\u53CA\u53E6\u5916 ${result.failed.length - 12} \u5F20\u4E0A\u4F20\u5931\u8D25\u56FE\u7247`);
        }
      }
      if (result.keptImages.length > 0) {
        errors.push(
          ...result.keptImages.slice(0, 12).map((path2) => `\u4ECD\u88AB\u5F15\u7528\uFF0C\u672A\u5220\u9664\uFF1A${path2}`)
        );
        if (result.keptImages.length > 12) {
          errors.push(
            `\u2026\u4EE5\u53CA\u53E6\u5916 ${result.keptImages.length - 12} \u5F20\u4ECD\u88AB\u5F15\u7528\u800C\u672A\u5220\u9664\u7684\u672C\u5730\u56FE\u7247`
          );
        }
      }
      if (result.deleteFailures.length > 0) {
        errors.push(
          ...result.deleteFailures.slice(0, 12).map((item) => `\u5220\u9664\u5931\u8D25\uFF1A${item.path}
${item.error}`)
        );
        if (result.deleteFailures.length > 12) {
          errors.push(
            `\u2026\u4EE5\u53CA\u53E6\u5916 ${result.deleteFailures.length - 12} \u5F20\u5220\u9664\u5931\u8D25\u56FE\u7247`
          );
        }
      }
      if (result.conflicts > 0) {
        errors.push(
          `\u6709 ${result.conflicts} \u7BC7\u7B14\u8BB0\u5728\u4E91\u7AEF\u5316\u671F\u95F4\u5185\u5BB9\u53D1\u751F\u53D8\u5316\uFF0C\u672A\u81EA\u52A8\u66F4\u65B0\u3002`
        );
      }
      if (errors.length > 0) {
        this.errorsEl.show();
        this.errorsEl.setText(errors.join("\n\n"));
      }
    }
    this.addCloseButton();
  }
  async run() {
    try {
      const result = await this.plugin.runCloudify(
        (progress) => this.renderProgress(progress)
      );
      this.finish(result);
    } catch (error) {
      this.running = false;
      this.modalEl.removeClass("mod-running");
      const message = errorMessage(error);
      this.statusEl.setText("\u4E91\u7AEF\u5316\u5931\u8D25");
      this.detailEl.setText(message);
      this.errorsEl.show();
      this.errorsEl.setText(message);
      this.setProgress(0);
      this.addCloseButton();
      new import_obsidian.Notice(`\u4E91\u7AEF\u5316\u5931\u8D25\uFF1A${message}`, 8e3);
    }
  }
};
var VaultCloudifyPlugin = class extends import_obsidian.Plugin {
  activeRun = false;
  async onload() {
    await this.loadSettings();
    this.addRibbonIcon("upload", "\u4E91\u7AEF\u5316\u56FE\u7247", () => this.openCloudifyModal());
    this.addCommand({
      id: "cloudify-vault-images",
      name: "\u4E91\u7AEF\u5316\u5F53\u524D Vault \u4E2D\u88AB\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247",
      callback: () => this.openCloudifyModal()
    });
    this.addSettingTab(new VaultCloudifySettingTab(this.app, this));
  }
  openCloudifyModal() {
    if (this.activeRun) {
      new import_obsidian.Notice("\u4E91\u7AEF\u5316\u6B63\u5728\u8FDB\u884C\u4E2D\uFF0C\u8BF7\u7B49\u5F85\u5F53\u524D\u4EFB\u52A1\u5B8C\u6210\u3002");
      return;
    }
    new CloudifyModal(this.app, this).open();
  }
  async loadSettings() {
    const data = await this.loadData();
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...data ?? {},
      cache: { ...data?.cache ?? {} }
    };
    if (!Number.isFinite(this.settings.concurrency)) {
      this.settings.concurrency = 3;
    }
    this.settings.concurrency = Math.max(
      1,
      Math.min(8, Math.round(this.settings.concurrency))
    );
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  getImageFiles() {
    return this.app.vault.getFiles().filter((file) => !file.path.startsWith(".") && isImagePath(file.path)).sort((a, b) => a.path.localeCompare(b.path));
  }
  async scanReferencedImages() {
    const allImages = this.getImageFiles();
    const imageByPath = new Map(allImages.map((file) => [file.path, file]));
    const referenced = /* @__PURE__ */ new Map();
    for (const note of this.app.vault.getMarkdownFiles()) {
      const cache = this.app.metadataCache.getFileCache(note);
      for (const item of [
        ...cache?.embeds ?? [],
        ...cache?.links ?? []
      ]) {
        if (!item.link) continue;
        const target = this.app.metadataCache.getFirstLinkpathDest(
          item.link,
          note.path
        );
        if (target instanceof import_obsidian.TFile && imageByPath.has(target.path)) {
          referenced.set(target.path, target);
        }
      }
      const content = await this.app.vault.read(note);
      for (const reference of findHtmlImageReferences(content)) {
        const target = this.resolveHtmlImageSource(reference.src, note.path);
        if (target instanceof import_obsidian.TFile && imageByPath.has(target.path)) {
          referenced.set(target.path, target);
        }
      }
    }
    return {
      referenced: [...referenced.values()].sort(
        (a, b) => a.path.localeCompare(b.path)
      ),
      allImages
    };
  }
  async waitForRemainingReferences(candidatePaths) {
    await sleep(350);
    let remaining = /* @__PURE__ */ new Set();
    for (let attempt = 0; attempt < 5; attempt++) {
      const { referenced } = await this.scanReferencedImages();
      remaining = new Set(
        referenced.filter((file) => candidatePaths.has(file.path)).map((file) => file.path)
      );
      if (remaining.size === 0) break;
      if (attempt < 4) await sleep(300);
    }
    return remaining;
  }
  async createUploadCopy(file, tempRoot) {
    const data = Buffer.from(await this.app.vault.readBinary(file));
    const hash = (0, import_crypto.createHash)("sha256").update(data).digest("hex").slice(0, 12);
    const extension = path.extname(file.name);
    const stem = path.basename(file.name, extension);
    const safeStem = stem.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "image";
    const uploadName = `${safeStem}-${hash}${extension}`;
    const directory = await import_fs.promises.mkdtemp(path.join(tempRoot, "img-"));
    const filePath = path.join(directory, uploadName);
    try {
      await import_fs.promises.writeFile(filePath, data);
    } catch (error) {
      await import_fs.promises.rm(directory, { recursive: true, force: true });
      throw error;
    }
    return {
      filePath,
      cleanup: async () => {
        await import_fs.promises.rm(directory, { recursive: true, force: true });
      }
    };
  }
  async uploadPathWithRetry(absolutePath) {
    const executable = this.settings.picgoPath.trim() || "picgo";
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { stdout, stderr } = await execFilePromise(executable, [
          "upload",
          absolutePath
        ]);
        const output = `${stdout}
${stderr}`.trim();
        if (output.includes("PicGo ERROR")) {
          throw new Error(
            output.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(-4).join("\n")
          );
        }
        const urls = output.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^https?:\/\//i.test(line));
        if (urls.length === 0) {
          throw new Error(
            `PicGo-Core \u6CA1\u6709\u8FD4\u56DE\u56FE\u7247\u94FE\u63A5\uFF1A${output.split(/\r?\n/).filter(Boolean).slice(-4).join(" | ") || "\uFF08\u65E0\u8F93\u51FA\uFF09"}`
          );
        }
        return urls[urls.length - 1];
      } catch (error) {
        lastError = error;
        if (attempt < 3) {
          await sleep(attempt * 800);
        }
      }
    }
    const code = lastError?.code;
    if (code === "ENOENT") {
      throw new Error(
        "\u627E\u4E0D\u5230 PicGo-Core \u53EF\u6267\u884C\u6587\u4EF6\u3002\u8BF7\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u586B\u5199 picgo \u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002"
      );
    }
    throw new Error(errorMessage(lastError));
  }
  async runCloudify(onProgress) {
    if (this.activeRun) {
      throw new Error("\u5DF2\u6709\u4E91\u7AEF\u5316\u4EFB\u52A1\u6B63\u5728\u8FD0\u884C\u3002");
    }
    this.activeRun = true;
    let tempRoot = null;
    try {
      const { referenced: imageFiles, allImages } = await this.scanReferencedImages();
      const total = imageFiles.length;
      const unreferenced = allImages.length - total;
      const urlByPath = /* @__PURE__ */ new Map();
      const failures = [];
      let uploaded = 0;
      let skippedCached = 0;
      let success = 0;
      let failed = 0;
      let processed = 0;
      const pendingFiles = [];
      for (const file of imageFiles) {
        const cached = this.settings.cache[file.path];
        const stat = file.stat;
        const usableCache = this.settings.skipCached && !!cached && cached.mtime === stat.mtime && cached.size === stat.size;
        if (usableCache && cached) {
          urlByPath.set(file.path, cached.url);
          skippedCached++;
          success++;
          processed++;
          continue;
        }
        pendingFiles.push(file);
      }
      const reportUpload = (current = "") => {
        onProgress({
          phase: "uploading",
          total,
          success,
          failed,
          processed,
          uploaded,
          skippedCached,
          current,
          deleted: 0,
          toDelete: 0
        });
      };
      reportUpload();
      if (pendingFiles.length > 0) {
        const root = await import_fs.promises.mkdtemp(
          path.join(os.tmpdir(), "vault-cloudify-")
        );
        tempRoot = root;
        const uploadTasks = [];
        for (const file of pendingFiles) {
          const stat = file.stat;
          uploadTasks.push(async () => {
            try {
              const uploadCopy = await this.createUploadCopy(file, root);
              let url;
              try {
                url = await this.uploadPathWithRetry(uploadCopy.filePath);
              } finally {
                try {
                  await uploadCopy.cleanup();
                } catch {
                }
              }
              urlByPath.set(file.path, url);
              this.settings.cache[file.path] = {
                url,
                mtime: stat.mtime,
                size: stat.size
              };
              uploaded++;
              success++;
            } catch (error) {
              delete this.settings.cache[file.path];
              failed++;
              failures.push({
                path: file.path,
                error: errorMessage(error)
              });
            } finally {
              processed++;
              reportUpload(file.name);
            }
          });
        }
        await runPool(uploadTasks, this.settings.concurrency);
      }
      await this.saveSettings();
      onProgress({
        phase: "updating-links",
        total,
        success,
        failed,
        processed,
        uploaded,
        skippedCached,
        current: "",
        deleted: 0,
        toDelete: 0
      });
      const linkResult = urlByPath.size > 0 ? await this.updateVaultLinks(urlByPath) : {
        updatedNotes: 0,
        updatedRefs: 0,
        conflicts: 0
      };
      let deleted = 0;
      let kept = 0;
      const keptImages = [];
      const deleteFailures = [];
      const candidatePaths = new Set(urlByPath.keys());
      if (candidatePaths.size > 0) {
        const remaining = await this.waitForRemainingReferences(
          candidatePaths
        );
        keptImages.push(...[...remaining].sort());
        kept = keptImages.length;
        const toDelete = [...candidatePaths].filter(
          (item) => !remaining.has(item)
        );
        const reportDelete = () => {
          onProgress({
            phase: "deleting",
            total,
            success,
            failed,
            processed,
            uploaded,
            skippedCached,
            current: "",
            deleted,
            toDelete: toDelete.length
          });
        };
        reportDelete();
        for (const item of toDelete) {
          const file = this.app.vault.getAbstractFileByPath(item);
          if (!(file instanceof import_obsidian.TFile)) {
            delete this.settings.cache[item];
            deleted++;
          } else {
            try {
              await this.app.vault.delete(file, true);
              delete this.settings.cache[item];
              deleted++;
            } catch (error) {
              deleteFailures.push({
                path: item,
                error: errorMessage(error)
              });
            }
          }
          reportDelete();
        }
      }
      for (const key of Object.keys(this.settings.cache)) {
        if (!this.app.vault.getAbstractFileByPath(key)) {
          delete this.settings.cache[key];
        }
      }
      await this.saveSettings();
      return {
        total,
        success,
        failed: failures,
        uploaded,
        skippedCached,
        updatedNotes: linkResult.updatedNotes,
        updatedRefs: linkResult.updatedRefs,
        conflicts: linkResult.conflicts,
        deleted,
        kept,
        keptImages,
        deleteFailures,
        unreferenced
      };
    } finally {
      if (tempRoot) {
        try {
          await import_fs.promises.rm(tempRoot, { recursive: true, force: true });
        } catch {
        }
      }
      this.activeRun = false;
    }
  }
  async updateVaultLinks(urlByPath) {
    let updatedNotes = 0;
    let updatedRefs = 0;
    let conflicts = 0;
    const markdownFiles = this.app.vault.getMarkdownFiles();
    for (const note of markdownFiles) {
      const cache = this.app.metadataCache.getFileCache(note);
      const references = [
        ...cache?.embeds ?? [],
        ...cache?.links ?? []
      ];
      const metadataReplacements = [];
      const seen = /* @__PURE__ */ new Set();
      for (const item of references) {
        if (!item.original || !item.position) continue;
        const target = this.app.metadataCache.getFirstLinkpathDest(
          item.link,
          note.path
        );
        if (!(target instanceof import_obsidian.TFile)) continue;
        const url = urlByPath.get(target.path);
        if (!url) continue;
        const replacement = rewriteLinkReference(item.original, url);
        if (!replacement || replacement === item.original) continue;
        const start = item.position.start.offset;
        const end = item.position.end.offset;
        const key = `${start}:${end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        metadataReplacements.push({
          start,
          end,
          original: item.original,
          replacement
        });
      }
      if (metadataReplacements.length === 0) {
        const content = await this.app.vault.read(note);
        if (!/<img\b/i.test(content)) continue;
      }
      let lastApplied = 0;
      let lastConflicts = 0;
      await this.app.vault.process(note, (data) => {
        const replacements = [...metadataReplacements];
        const htmlReferences = findHtmlImageReferences(data);
        for (const reference of htmlReferences) {
          const overlapsMetadata = metadataReplacements.some(
            (item) => reference.start < item.end && reference.end > item.start
          );
          if (overlapsMetadata) continue;
          if (data.slice(reference.start, reference.end) !== reference.src) {
            continue;
          }
          const target = this.resolveHtmlImageSource(
            reference.src,
            note.path
          );
          if (!target) continue;
          const url = urlByPath.get(target.path);
          if (!url) continue;
          replacements.push({
            start: reference.start,
            end: reference.end,
            original: reference.src,
            replacement: url
          });
        }
        const result = applyLinkReplacements(data, replacements);
        lastApplied = result.applied;
        lastConflicts = result.conflicts;
        return result.content;
      });
      if (lastConflicts > 0) {
        conflicts++;
      } else if (lastApplied > 0) {
        updatedNotes++;
        updatedRefs += lastApplied;
      }
    }
    return { updatedNotes, updatedRefs, conflicts };
  }
  resolveHtmlImageSource(source, notePath) {
    let value = source.trim();
    if (!value) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return null;
    if (value.startsWith("<") && value.endsWith(">")) {
      value = value.slice(1, -1);
    }
    value = value.replace(/&amp;/g, "&");
    const candidates = /* @__PURE__ */ new Set([value]);
    try {
      candidates.add(decodeURIComponent(value));
    } catch {
    }
    for (const candidate of [...candidates]) {
      candidates.add(candidate.split("#")[0].split("?")[0]);
    }
    for (const candidate of candidates) {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      const resolved = this.app.metadataCache.getFirstLinkpathDest(
        trimmed,
        notePath
      );
      if (resolved instanceof import_obsidian.TFile) return resolved;
      const relative = path.posix.normalize(
        path.posix.join(path.posix.dirname(notePath), trimmed)
      );
      const relativeFile = this.app.vault.getAbstractFileByPath(relative);
      if (relativeFile instanceof import_obsidian.TFile) return relativeFile;
      const rootFile = this.app.vault.getAbstractFileByPath(
        trimmed.replace(/^\/+/, "")
      );
      if (rootFile instanceof import_obsidian.TFile) return rootFile;
    }
    return null;
  }
};
var VaultCloudifySettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Vault Cloudify \u8BBE\u7F6E" });
    containerEl.createEl("p", {
      text: "\u7C98\u8D34\u56FE\u7247\u4ECD\u7531 Obsidian \u9ED8\u8BA4\u4FDD\u5B58\u5230\u672C\u5730\u3002\u70B9\u51FB\u201C\u4E91\u7AEF\u5316\u56FE\u7247\u201D\u540E\uFF0C\u63D2\u4EF6\u53EA\u4E0A\u4F20\u88AB\u6587\u6863\u5F15\u7528\u7684\u672C\u5730\u56FE\u7247\uFF1B\u94FE\u63A5\u66FF\u6362\u786E\u8BA4\u6210\u529F\u540E\uFF0C\u4F1A\u6C38\u4E45\u5220\u9664\u8FD9\u4E9B\u672C\u5730\u539F\u56FE\uFF0C\u672A\u88AB\u5F15\u7528\u7684\u56FE\u7247\u4FDD\u6301\u4E0D\u52A8\u3002",
      cls: "vault-cloudify-detail"
    });
    containerEl.createEl("p", {
      text: "\u6CE8\u610F\uFF1A\u5220\u9664\u672C\u5730\u539F\u56FE\u4E0D\u53EF\u64A4\u9500\uFF0C\u4E14\u4E0D\u4F1A\u8FDB\u5165\u56DE\u6536\u7AD9\u3002\u8BF7\u5148\u786E\u4FDD PicGo \u56FE\u5E8A\u914D\u7F6E\u53EF\u7528\u3002",
      cls: "vault-cloudify-detail"
    });
    new import_obsidian.Setting(containerEl).setName("PicGo-Core \u53EF\u6267\u884C\u6587\u4EF6").setDesc("\u586B\u5199 picgo \u7684\u7EDD\u5BF9\u8DEF\u5F84\uFF1B\u7559\u7A7A\u5219\u4F7F\u7528 PATH \u4E2D\u7684 picgo\u3002").addText(
      (text) => text.setPlaceholder("picgo").setValue(this.plugin.settings.picgoPath).onChange(async (value) => {
        this.plugin.settings.picgoPath = value.trim() || "picgo";
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u5E76\u53D1\u4E0A\u4F20\u6570").setDesc("\u540C\u65F6\u8C03\u7528 PicGo-Core \u4E0A\u4F20\u7684\u56FE\u7247\u6570\u91CF\uFF0C\u5EFA\u8BAE 2\uFF5E4\u3002").addSlider(
      (slider) => slider.setLimits(1, 8, 1).setValue(this.plugin.settings.concurrency).setDynamicTooltip().onChange(async (value) => {
        this.plugin.settings.concurrency = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u8DF3\u8FC7\u5DF2\u4E0A\u4F20\u7684\u56FE\u7247").setDesc("\u672C\u5730\u6587\u4EF6\u672A\u4FEE\u6539\u4E14\u5DF2\u6709\u4E0A\u4F20\u8BB0\u5F55\u65F6\u8DF3\u8FC7\u4E0A\u4F20\uFF0C\u76F4\u63A5\u590D\u7528\u56FE\u5E8A\u94FE\u63A5\uFF0C\u968F\u540E\u4ECD\u4F1A\u5728\u94FE\u63A5\u66FF\u6362\u786E\u8BA4\u540E\u5220\u9664\u672C\u5730\u539F\u56FE\u3002").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.skipCached).onChange(async (value) => {
        this.plugin.settings.skipCached = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian.Setting(containerEl).setName("\u4E0A\u4F20\u7F13\u5B58").setDesc(`\u5F53\u524D\u5DF2\u7F13\u5B58 ${Object.keys(this.plugin.settings.cache).length} \u5F20\u56FE\u7247\u7684\u4E0A\u4F20\u8BB0\u5F55\u3002`).addButton(
      (button) => button.setButtonText("\u6E05\u7A7A\u7F13\u5B58").setWarning().onClick(async () => {
        this.plugin.settings.cache = {};
        await this.plugin.saveSettings();
        this.display();
      })
    );
  }
};
