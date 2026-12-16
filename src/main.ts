import { App, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile } from "obsidian";
import { execFile } from "child_process";
import { createHash } from "crypto";
import { promises as fsPromises } from "fs";
import * as os from "os";
import * as path from "path";
import {
  applyLinkReplacements,
  findHtmlImageReferences,
  isImagePath,
  LinkReplacement,
  rewriteLinkReference,
} from "./links";

interface UploadCacheEntry {
  url: string;
  mtime: number;
  size: number;
}

interface VaultCloudifySettings {
  picgoPath: string;
  concurrency: number;
  skipCached: boolean;
  cache: Record<string, UploadCacheEntry>;
}

const DEFAULT_SETTINGS: VaultCloudifySettings = {
  picgoPath: "picgo",
  concurrency: 3,
  skipCached: true,
  cache: {},
};

type CloudifyPhase = "uploading" | "updating-links" | "deleting";

interface CloudifyProgress {
  phase: CloudifyPhase;
  total: number;
  success: number;
  failed: number;
  processed: number;
  uploaded: number;
  skippedCached: number;
  current: string;
  deleted: number;
  toDelete: number;
}

interface UploadFailure {
  path: string;
  error: string;
}

interface DeleteFailure {
  path: string;
  error: string;
}

interface CloudifyResult {
  total: number;
  success: number;
  failed: UploadFailure[];
  uploaded: number;
  skippedCached: number;
  updatedNotes: number;
  updatedRefs: number;
  conflicts: number;
  deleted: number;
  kept: number;
  keptImages: string[];
  deleteFailures: DeleteFailure[];
  unreferenced: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function execFilePromise(
  executable: string,
  args: string[]
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      executable,
      args,
      {
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
        timeout: 180_000,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = stripAnsi(`${stdout}\n${stderr}`).trim();
          const wrapped = new Error(
            detail ? `${error.message}\n${detail}` : error.message
          );
          (wrapped as Error & { code?: string }).code = (
            error as NodeJS.ErrnoException
          ).code;
          reject(wrapped);
          return;
        }
        resolve({ stdout: stripAnsi(stdout), stderr: stripAnsi(stderr) });
      }
    );
  });
}

async function runPool(
  tasks: Array<() => Promise<void>>,
  concurrency: number
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const index = next++;
      if (index >= tasks.length) return;
      await tasks[index]();
    }
  };
  const count = Math.max(1, Math.min(concurrency, tasks.length));
  await Promise.all(Array.from({ length: count }, () => worker()));
}

class CloudifyModal extends Modal {
  private running = true;
  private statusEl!: HTMLElement;
  private progressEl!: HTMLElement;
  private fillEl!: HTMLElement;
  private percentEl!: HTMLElement;
  private detailEl!: HTMLElement;
  private errorsEl!: HTMLElement;
  private actionsEl!: HTMLElement;

  constructor(
    app: App,
    private readonly plugin: VaultCloudifyPlugin
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vault-cloudify-modal");
    this.modalEl.addClass("mod-running");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "云端化图片" });
    contentEl.createEl("p", {
      text: "只处理被文档引用的本地图片；上传成功并确认链接替换后，会删除这些本地原图。未被引用的图片保持不动。",
      cls: "vault-cloudify-detail",
    });
    this.statusEl = contentEl.createEl("p", {
      text: "正在检查被文档引用的本地图片…",
      cls: "vault-cloudify-status",
    });

    const row = contentEl.createDiv({ cls: "vault-cloudify-progress-row" });
    this.progressEl = row.createDiv({
      cls: "vault-cloudify-progress",
      attr: {
        role: "progressbar",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-valuenow": "0",
      },
    });
    this.fillEl = this.progressEl.createDiv({ cls: "vault-cloudify-progress-fill" });
    this.percentEl = row.createDiv({ cls: "vault-cloudify-percent", text: "0%" });
    this.detailEl = contentEl.createEl("p", { cls: "vault-cloudify-detail", text: "" });
    this.errorsEl = contentEl.createDiv({ cls: "vault-cloudify-errors" });
    this.errorsEl.hide();
    this.actionsEl = contentEl.createDiv({ cls: "vault-cloudify-actions" });

    void this.run();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  close(): void {
    if (this.running) {
      new Notice("正在云端化，请等待完成后再关闭。");
      return;
    }
    super.close();
  }

  private setProgress(percent: number): void {
    const safe = Math.max(0, Math.min(100, Math.round(percent)));
    this.fillEl.style.width = `${safe}%`;
    this.percentEl.setText(`${safe}%`);
    this.progressEl.setAttribute("aria-valuenow", String(safe));
  }

  private renderProgress(progress: CloudifyProgress): void {
    if (progress.phase === "uploading") {
      this.statusEl.setText("正在上传引用图片…");
      const percent =
        progress.total === 0
          ? 99
          : Math.min(99, Math.floor((progress.success / progress.total) * 100));
      this.setProgress(percent);
      const current = progress.current ? ` · ${progress.current}` : "";
      this.detailEl.setText(
        `成功 ${progress.success} / ${progress.total}，失败 ${progress.failed}${current}`
      );
      return;
    }

    if (progress.phase === "updating-links") {
      this.statusEl.setText("正在更新文档链接…");
      const percent =
        progress.total === 0
          ? 99
          : Math.min(
              99,
              Math.floor((progress.success / progress.total) * 100)
            );
      this.setProgress(percent);
      this.detailEl.setText(
        `图片上传成功 ${progress.success} / ${progress.total}，失败 ${progress.failed}`
      );
      return;
    }

    this.statusEl.setText("正在删除已上传的本地原图…");
    const percent =
      progress.total === 0
        ? 99
        : Math.min(
            99,
            Math.floor((progress.success / progress.total) * 100)
          );
    this.setProgress(percent);
    this.detailEl.setText(
      `已删除 ${progress.deleted} / ${progress.toDelete} 张；本地原图仅在链接替换确认后删除`
    );
  }

  private addCloseButton(): void {
    this.actionsEl.empty();
    const button = this.actionsEl.createEl("button", {
      text: "关闭",
      cls: "mod-cta",
    });
    button.addEventListener("click", () => this.close());
  }

  private finish(result: CloudifyResult): void {
    this.running = false;
    this.modalEl.removeClass("mod-running");
    const fullyComplete =
      result.total === 0 ||
      (result.failed.length === 0 &&
        result.deleteFailures.length === 0 &&
        result.kept === 0 &&
        result.deleted === result.total);
    const percent =
      result.total === 0
        ? 100
        : Math.floor((result.deleted / result.total) * 100);
    this.setProgress(percent);
    const unreferencedNote =
      result.unreferenced > 0
        ? `未被文档引用的本地图片 ${result.unreferenced} 张保持不动。`
        : "";
    const errors: string[] = [];

    if (result.total === 0) {
      this.statusEl.setText("没有需要云端化的图片");
      this.detailEl.setText(
        result.unreferenced > 0
          ? `没有找到被文档引用的本地图片；${unreferencedNote}`
          : "这个 Vault 中没有被文档引用的本地图片。"
      );
    } else if (fullyComplete) {
      this.statusEl.setText("云端化完成");
      this.detailEl.setText(
        `新上传 ${result.uploaded} 张，跳过已上传 ${result.skippedCached} 张；已更新 ${result.updatedNotes} 篇笔记中的 ${result.updatedRefs} 处图片链接；已删除本地原图 ${result.deleted} 张。${unreferencedNote}`
      );
    } else {
      const hasUploadFailures = result.failed.length > 0;
      this.statusEl.setText(
        hasUploadFailures
          ? "部分图片上传失败"
          : "云端化完成，但有本地原图未删除"
      );
      this.detailEl.setText(
        `成功上传 ${result.success} / ${result.total} 张；已更新 ${result.updatedNotes} 篇笔记中的 ${result.updatedRefs} 处链接；已删除本地原图 ${result.deleted} 张。${unreferencedNote}`
      );
      if (hasUploadFailures) {
        errors.push(
          ...result.failed
            .slice(0, 12)
            .map((item) => `上传失败：${item.path}\n${item.error}`)
        );
        if (result.failed.length > 12) {
          errors.push(`…以及另外 ${result.failed.length - 12} 张上传失败图片`);
        }
      }
      if (result.keptImages.length > 0) {
        errors.push(
          ...result.keptImages
            .slice(0, 12)
            .map((path) => `仍被引用，未删除：${path}`)
        );
        if (result.keptImages.length > 12) {
          errors.push(
            `…以及另外 ${result.keptImages.length - 12} 张仍被引用而未删除的本地图片`
          );
        }
      }
      if (result.deleteFailures.length > 0) {
        errors.push(
          ...result.deleteFailures
            .slice(0, 12)
            .map((item) => `删除失败：${item.path}\n${item.error}`)
        );
        if (result.deleteFailures.length > 12) {
          errors.push(
            `…以及另外 ${result.deleteFailures.length - 12} 张删除失败图片`
          );
        }
      }
      if (result.conflicts > 0) {
        errors.push(
          `有 ${result.conflicts} 篇笔记在云端化期间内容发生变化，未自动更新。`
        );
      }
      if (errors.length > 0) {
        this.errorsEl.show();
        this.errorsEl.setText(errors.join("\n\n"));
      }
    }

    this.addCloseButton();
  }

  private async run(): Promise<void> {
    try {
      const result = await this.plugin.runCloudify((progress) =>
        this.renderProgress(progress)
      );
      this.finish(result);
    } catch (error) {
      this.running = false;
      this.modalEl.removeClass("mod-running");
      const message = errorMessage(error);
      this.statusEl.setText("云端化失败");
      this.detailEl.setText(message);
      this.errorsEl.show();
      this.errorsEl.setText(message);
      this.setProgress(0);
      this.addCloseButton();
      new Notice(`云端化失败：${message}`, 8000);
    }
  }
}

export default class VaultCloudifyPlugin extends Plugin {
  declare settings: VaultCloudifySettings;
  private activeRun = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addRibbonIcon("upload", "云端化图片", () => this.openCloudifyModal());
    this.addCommand({
      id: "cloudify-vault-images",
      name: "云端化当前 Vault 中被引用的本地图片",
      callback: () => this.openCloudifyModal(),
    });
    this.addSettingTab(new VaultCloudifySettingTab(this.app, this));
  }

  private openCloudifyModal(): void {
    if (this.activeRun) {
      new Notice("云端化正在进行中，请等待当前任务完成。");
      return;
    }
    new CloudifyModal(this.app, this).open();
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<VaultCloudifySettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(data ?? {}),
      cache: { ...(data?.cache ?? {}) },
    };
    if (!Number.isFinite(this.settings.concurrency)) {
      this.settings.concurrency = 3;
    }
    this.settings.concurrency = Math.max(
      1,
      Math.min(8, Math.round(this.settings.concurrency))
    );
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private getImageFiles(): TFile[] {
    return this.app.vault
      .getFiles()
      .filter((file) => !file.path.startsWith(".") && isImagePath(file.path))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  private async scanReferencedImages(): Promise<{
    referenced: TFile[];
    allImages: TFile[];
  }> {
    const allImages = this.getImageFiles();
    const imageByPath = new Map(allImages.map((file) => [file.path, file]));
    const referenced = new Map<string, TFile>();

    for (const note of this.app.vault.getMarkdownFiles()) {
      const cache = this.app.metadataCache.getFileCache(note);
      for (const item of [
        ...(cache?.embeds ?? []),
        ...(cache?.links ?? []),
      ]) {
        if (!item.link) continue;
        const target = this.app.metadataCache.getFirstLinkpathDest(
          item.link,
          note.path
        );
        if (target instanceof TFile && imageByPath.has(target.path)) {
          referenced.set(target.path, target);
        }
      }

      const content = await this.app.vault.read(note);
      for (const reference of findHtmlImageReferences(content)) {
        const target = this.resolveHtmlImageSource(reference.src, note.path);
        if (target instanceof TFile && imageByPath.has(target.path)) {
          referenced.set(target.path, target);
        }
      }
    }

    return {
      referenced: [...referenced.values()].sort((a, b) =>
        a.path.localeCompare(b.path)
      ),
      allImages,
    };
  }

  private async waitForRemainingReferences(
    candidatePaths: Set<string>
  ): Promise<Set<string>> {
    await sleep(350);
    let remaining = new Set<string>();
    for (let attempt = 0; attempt < 5; attempt++) {
      const { referenced } = await this.scanReferencedImages();
      remaining = new Set(
        referenced
          .filter((file) => candidatePaths.has(file.path))
          .map((file) => file.path)
      );
      if (remaining.size === 0) break;
      if (attempt < 4) await sleep(300);
    }
    return remaining;
  }

  private async createUploadCopy(
    file: TFile,
    tempRoot: string
  ): Promise<{ filePath: string; cleanup: () => Promise<void> }> {
    const data = Buffer.from(await this.app.vault.readBinary(file));
    const hash = createHash("sha256").update(data).digest("hex").slice(0, 12);
    const extension = path.extname(file.name);
    const stem = path.basename(file.name, extension);
    const safeStem =
      stem
        .replace(/[^\p{L}\p{N}._-]+/gu, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 80) || "image";
    const uploadName = `${safeStem}-${hash}${extension}`;
    const directory = await fsPromises.mkdtemp(path.join(tempRoot, "img-"));
    const filePath = path.join(directory, uploadName);
    try {
      await fsPromises.writeFile(filePath, data);
    } catch (error) {
      await fsPromises.rm(directory, { recursive: true, force: true });
      throw error;
    }
    return {
      filePath,
      cleanup: async () => {
        await fsPromises.rm(directory, { recursive: true, force: true });
      },
    };
  }

  private async uploadPathWithRetry(absolutePath: string): Promise<string> {
    const executable = this.settings.picgoPath.trim() || "picgo";
    let lastError: unknown;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const { stdout, stderr } = await execFilePromise(executable, [
          "upload",
          absolutePath,
        ]);
        const output = `${stdout}\n${stderr}`.trim();
        if (output.includes("PicGo ERROR")) {
          throw new Error(
            output
              .split(/\r?\n/)
              .filter((line) => line.trim().length > 0)
              .slice(-4)
              .join("\n")
          );
        }
        const urls = output
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => /^https?:\/\//i.test(line));
        if (urls.length === 0) {
          throw new Error(
            `PicGo-Core 没有返回图片链接：${
              output.split(/\r?\n/).filter(Boolean).slice(-4).join(" | ") ||
              "（无输出）"
            }`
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

    const code = (lastError as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") {
      throw new Error(
        "找不到 PicGo-Core 可执行文件。请在插件设置中填写 picgo 的绝对路径。"
      );
    }
    throw new Error(errorMessage(lastError));
  }

  async runCloudify(
    onProgress: (progress: CloudifyProgress) => void
  ): Promise<CloudifyResult> {
    if (this.activeRun) {
      throw new Error("已有云端化任务正在运行。");
    }
    this.activeRun = true;
    let tempRoot: string | null = null;

    try {
      const { referenced: imageFiles, allImages } =
        await this.scanReferencedImages();
      const total = imageFiles.length;
      const unreferenced = allImages.length - total;
      const urlByPath = new Map<string, string>();
      const failures: UploadFailure[] = [];
      let uploaded = 0;
      let skippedCached = 0;
      let success = 0;
      let failed = 0;
      let processed = 0;

      const pendingFiles: TFile[] = [];
      for (const file of imageFiles) {
        const cached = this.settings.cache[file.path];
        const stat = file.stat;
        const usableCache =
          this.settings.skipCached &&
          !!cached &&
          cached.mtime === stat.mtime &&
          cached.size === stat.size;

        if (usableCache && cached) {
          urlByPath.set(file.path, cached.url);
          skippedCached++;
          success++;
          processed++;
          continue;
        }
        pendingFiles.push(file);
      }

      const reportUpload = (current = ""): void => {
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
          toDelete: 0,
        });
      };
      reportUpload();

      if (pendingFiles.length > 0) {
        const root = await fsPromises.mkdtemp(
          path.join(os.tmpdir(), "vault-cloudify-")
        );
        tempRoot = root;
        const uploadTasks: Array<() => Promise<void>> = [];
        for (const file of pendingFiles) {
          const stat = file.stat;
          uploadTasks.push(async () => {
            try {
              const uploadCopy = await this.createUploadCopy(file, root);
              let url: string;
              try {
                url = await this.uploadPathWithRetry(uploadCopy.filePath);
              } finally {
                try {
                  await uploadCopy.cleanup();
                } catch {
                  // Temporary upload copies are best-effort cleanup.
                }
              }
              urlByPath.set(file.path, url);
              this.settings.cache[file.path] = {
                url,
                mtime: stat.mtime,
                size: stat.size,
              };
              uploaded++;
              success++;
            } catch (error) {
              delete this.settings.cache[file.path];
              failed++;
              failures.push({
                path: file.path,
                error: errorMessage(error),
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
        toDelete: 0,
      });

      const linkResult =
        urlByPath.size > 0 ? await this.updateVaultLinks(urlByPath) : {
          updatedNotes: 0,
          updatedRefs: 0,
          conflicts: 0,
        };

      let deleted = 0;
      let kept = 0;
      const keptImages: string[] = [];
      const deleteFailures: DeleteFailure[] = [];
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
        const reportDelete = (): void => {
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
            toDelete: toDelete.length,
          });
        };
        reportDelete();
        for (const item of toDelete) {
          const file = this.app.vault.getAbstractFileByPath(item);
          if (!(file instanceof TFile)) {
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
                error: errorMessage(error),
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
        unreferenced,
      };
    } finally {
      if (tempRoot) {
        try {
          await fsPromises.rm(tempRoot, { recursive: true, force: true });
        } catch {
          // Best-effort cleanup of temporary upload copies.
        }
      }
      this.activeRun = false;
    }
  }

  private async updateVaultLinks(urlByPath: Map<string, string>): Promise<{
    updatedNotes: number;
    updatedRefs: number;
    conflicts: number;
  }> {
    let updatedNotes = 0;
    let updatedRefs = 0;
    let conflicts = 0;
    const markdownFiles = this.app.vault.getMarkdownFiles();

    for (const note of markdownFiles) {
      const cache = this.app.metadataCache.getFileCache(note);
      const references = [
        ...(cache?.embeds ?? []),
        ...(cache?.links ?? []),
      ];

      const metadataReplacements: LinkReplacement[] = [];
      const seen = new Set<string>();
      for (const item of references) {
        if (!item.original || !item.position) continue;
        const target = this.app.metadataCache.getFirstLinkpathDest(
          item.link,
          note.path
        );
        if (!(target instanceof TFile)) continue;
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
          replacement,
        });
      }

      // HTML image tags are not part of Obsidian's metadata cache. Read the
      // note to avoid rewriting every Markdown file in a large vault.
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
            (item) =>
              reference.start < item.end && reference.end > item.start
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
            replacement: url,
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

  private resolveHtmlImageSource(
    source: string,
    notePath: string
  ): TFile | null {
    let value = source.trim();
    if (!value) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return null;
    if (value.startsWith("<") && value.endsWith(">")) {
      value = value.slice(1, -1);
    }
    value = value.replace(/&amp;/g, "&");

    const candidates = new Set<string>([value]);
    try {
      candidates.add(decodeURIComponent(value));
    } catch {
      // Malformed percent escapes are treated as a literal path.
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
      if (resolved instanceof TFile) return resolved;

      const relative = path.posix.normalize(
        path.posix.join(path.posix.dirname(notePath), trimmed)
      );
      const relativeFile = this.app.vault.getAbstractFileByPath(relative);
      if (relativeFile instanceof TFile) return relativeFile;

      const rootFile = this.app.vault.getAbstractFileByPath(
        trimmed.replace(/^\/+/, "")
      );
      if (rootFile instanceof TFile) return rootFile;
    }

    return null;
  }
}

class VaultCloudifySettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: VaultCloudifyPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Vault Cloudify 设置" });
    containerEl.createEl("p", {
      text: "粘贴图片仍由 Obsidian 默认保存到本地。点击“云端化图片”后，插件只上传被文档引用的本地图片；链接替换确认成功后，会永久删除这些本地原图，未被引用的图片保持不动。",
      cls: "vault-cloudify-detail",
    });
    containerEl.createEl("p", {
      text: "注意：删除本地原图不可撤销，且不会进入回收站。请先确保 PicGo 图床配置可用。",
      cls: "vault-cloudify-detail",
    });

    new Setting(containerEl)
      .setName("PicGo-Core 可执行文件")
      .setDesc("填写 picgo 的绝对路径；留空则使用 PATH 中的 picgo。")
      .addText((text) =>
        text
          .setPlaceholder("picgo")
          .setValue(this.plugin.settings.picgoPath)
          .onChange(async (value) => {
            this.plugin.settings.picgoPath = value.trim() || "picgo";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("并发上传数")
      .setDesc("同时调用 PicGo-Core 上传的图片数量，建议 2～4。")
      .addSlider((slider) =>
        slider
          .setLimits(1, 8, 1)
          .setValue(this.plugin.settings.concurrency)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.concurrency = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("跳过已上传的图片")
      .setDesc("本地文件未修改且已有上传记录时跳过上传，直接复用图床链接，随后仍会在链接替换确认后删除本地原图。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.skipCached)
          .onChange(async (value) => {
            this.plugin.settings.skipCached = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("上传缓存")
      .setDesc(`当前已缓存 ${Object.keys(this.plugin.settings.cache).length} 张图片的上传记录。`)
      .addButton((button) =>
        button
          .setButtonText("清空缓存")
          .setWarning()
          .onClick(async () => {
            this.plugin.settings.cache = {};
            await this.plugin.saveSettings();
            this.display();
          })
      );
  }
}
