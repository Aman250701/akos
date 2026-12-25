function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildStandaloneHtmlDoc(opts: {
  title: string;
  bodyHtml: string;
  css?: string;
  js?: string;
}): string {
  const safeCss = (opts.css ?? '').replace(/<\/style/gi, '<\\/style');
  const safeJs = (opts.js ?? '').replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(opts.title)}</title>
<style>${safeCss}</style>
</head>
<body>
${opts.bodyHtml}
${safeJs ? `<script>\n${safeJs}\n</script>` : ''}
</body>
</html>
`;
}

export function markdownToStandaloneHtml(title: string, markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inCode = false;
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const raw of lines) {
    if (raw.startsWith('```')) {
      closeList();
      if (!inCode) {
        out.push('<pre><code>');
        inCode = true;
      } else {
        out.push('</code></pre>');
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      out.push(escapeHtml(raw));
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (h) {
      closeList();
      const lvl = h[1].length;
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }
    const li = /^[-*]\s+(.*)$/.exec(raw);
    if (li) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (!raw.trim()) {
      closeList();
      continue;
    }
    closeList();
    out.push(`<p>${inline(raw)}</p>`);
  }
  closeList();
  if (inCode) out.push('</code></pre>');

  const css = `body{font-family:system-ui,-apple-system,sans-serif;line-height:1.65;max-width:760px;margin:40px auto;padding:0 20px;color:#0f172a;background:#f8fafc}pre{background:#0f172a;color:#e2e8f0;padding:14px;border-radius:10px;overflow:auto}code{font-family:ui-monospace,monospace;font-size:0.92em}h1,h2,h3{line-height:1.25}`;
  return buildStandaloneHtmlDoc({ title, bodyHtml: out.join('\n'), css });
}
