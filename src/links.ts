export const IMAGE_EXTENSIONS = new Set([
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
  "heif",
]);

export interface LinkReplacement {
  start: number;
  end: number;
  original: string;
  replacement: string;
}

export interface HtmlImageReference {
  start: number;
  end: number;
  src: string;
}

interface TextRange {
  start: number;
  end: number;
}

export function isImagePath(path: string): boolean {
  const match = /\.([^./]+)$/.exec(path);
  return !!match && IMAGE_EXTENSIONS.has(match[1].toLowerCase());
}

function findFencedCodeRanges(content: string): TextRange[] {
  const ranges: TextRange[] = [];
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
      if (
        closing &&
        closing[1][0] === fenceChar &&
        closing[1].length >= fenceLength
      ) {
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

function findInlineCodeRanges(
  content: string,
  start: number,
  end: number
): TextRange[] {
  const ranges: TextRange[] = [];
  let i = start;
  while (i < end) {
    if (content[i] !== "`") {
      i++;
      continue;
    }

    let openerLength = 1;
    while (
      i + openerLength < end &&
      content[i + openerLength] === "`"
    ) {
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

function findCodeRanges(content: string): TextRange[] {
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

function isInRanges(position: number, ranges: TextRange[]): boolean {
  return ranges.some(
    (range) => position >= range.start && position < range.end
  );
}

/**
 * Find src attribute value ranges of HTML <img> tags in Markdown content.
 * Fenced and inline code are skipped so examples in code are not changed.
 */
export function findHtmlImageReferences(
  content: string
): HtmlImageReference[] {
  const codeRanges = findCodeRanges(content);
  const references: HtmlImageReference[] = [];
  const tagPattern = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;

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
    let valueEndInTag: number;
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
      src,
    });
  }

  return references;
}

function rewriteWikiReference(original: string, url: string): string | null {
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
    // Obsidian's Markdown image syntax keeps size information after the pipe:
    // ![[image.png|300]] -> ![image.png|300](url)
    if (/^\d+(?:x\d+)?$/i.test(suffix)) {
      return `![${target}|${suffix}](${url})`;
    }
    // A non-numeric suffix is alt text in the wiki embed syntax.
    return `![${suffix}](${url})`;
  }

  return `[${suffix || target}](${url})`;
}

function rewriteMarkdownReference(original: string, url: string): string | null {
  // Use the last "](" because alt text itself may contain brackets.
  const labelEnd = original.lastIndexOf("](");
  if (labelEnd < 0 || !original.endsWith(")")) return null;

  const destinationStart = labelEnd + 2;
  if (destinationStart >= original.length - 1) return null;

  let destinationEnd: number;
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

/**
 * Rewrite one Obsidian/Markdown image reference to a hosted URL.
 * The caller has already resolved the reference to a local image file.
 */
export function rewriteLinkReference(original: string, url: string): string | null {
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

/**
 * Apply replacements to file content. If any cached source range no longer
 * matches (for example because the note changed during upload), nothing from
 * that note is applied.
 */
export function applyLinkReplacements(
  content: string,
  replacements: LinkReplacement[]
): { content: string; applied: number; conflicts: number } {
  if (replacements.length === 0) {
    return { content, applied: 0, conflicts: 0 };
  }

  const conflicts = replacements.filter(
    (item) =>
      item.start < 0 ||
      item.end > content.length ||
      content.slice(item.start, item.end) !== item.original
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
