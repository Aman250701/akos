import { dirname, normalizePath } from './vfs';

export interface BundledProjectResult {
  html: string;
  inlinedCount: number;
  assets: string[];
}

export function resolveRelativeVfsPath(baseDir: string, rawRef: string): string | null {
  const ref = rawRef.trim();
  if (
    !ref ||
    ref.startsWith('#') ||
    ref.startsWith('//') ||
    /^(https?:|data:|blob:|mailto:|tel:|javascript:)/i.test(ref)
  ) {
    return null;
  }
  const clean = ref.split(/[?#]/)[0];
  if (!clean) return null;
  return normalizePath(clean, baseDir);
}

/**
 * Bundles a local HTML entry file with its relative CSS stylesheets, JS scripts,
 * and local <img> assets from the VFS so multi-file web projects run live inside
 * a sandboxed Browser iframe with zero HTTP server required.
 */
export async function bundleHtmlProject(
  htmlPath: string,
  readText: (path: string) => string | null,
  readDataUrl?: (path: string) => Promise<string | null>,
): Promise<BundledProjectResult> {
  const source = readText(htmlPath);
  if (source === null) {
    return { html: '', inlinedCount: 0, assets: [] };
  }

  const baseDir = dirname(htmlPath);
  const assets: string[] = [];
  let inlinedCount = 0;
  let out = source;

  // 1) Inline relative <link rel="stylesheet" href="...">
  out = out.replace(
    /<link\b([^>]*?)\bhref=["']([^"']+)["']([^>]*?)>/gi,
    (match, before: string, href: string, after: string) => {
      const attrs = `${before} ${after}`;
      if (!/\brel=["']stylesheet["']/i.test(attrs)) return match;
      const target = resolveRelativeVfsPath(baseDir, href);
      if (!target) return match;
      const css = readText(target);
      if (css === null) return match;
      const safeCss = css.replace(/<\/style/gi, '<\\/style');
      assets.push(target);
      inlinedCount += 1;
      return `<style data-akos-asset="${target}">\n${safeCss}\n</style>`;
    },
  );

  // 2) Inline relative <script src="..."></script>
  out = out.replace(
    /<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*?)>\s*<\/script>/gi,
    (match, before: string, src: string, after: string) => {
      const attrs = `${before} ${after}`;
      const target = resolveRelativeVfsPath(baseDir, src);
      if (!target) return match;
      const js = readText(target);
      if (js === null) return match;
      const safeJs = js.replace(/<\/script/gi, '<\\/script');
      const isModule = /\btype=["']module["']/i.test(attrs);
      assets.push(target);
      inlinedCount += 1;
      return `<script${isModule ? ' type="module"' : ''} data-akos-asset="${target}">\n${safeJs}\n</script>`;
    },
  );

  // 3) Inline relative <img src="..."> as data URLs when reader is provided
  if (readDataUrl) {
    const imgMatches: Array<{ full: string; src: string; before: string; after: string }> = [];
    const imgRe = /<img\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*?)>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(out)) !== null) {
      imgMatches.push({ full: m[0], before: m[1], src: m[2], after: m[3] });
    }
    const replacements = new Map<string, string>();
    for (const item of imgMatches) {
      if (replacements.has(item.full)) continue;
      const target = resolveRelativeVfsPath(baseDir, item.src);
      if (!target) continue;
      const dataUrl = await readDataUrl(target);
      if (!dataUrl) continue;
      replacements.set(item.full, `<img${item.before}src="${dataUrl}"${item.after}>`);
      assets.push(target);
      inlinedCount += 1;
    }
    for (const [orig, repl] of replacements.entries()) {
      out = out.split(orig).join(repl);
    }
  }

  return { html: out, inlinedCount, assets };
}
