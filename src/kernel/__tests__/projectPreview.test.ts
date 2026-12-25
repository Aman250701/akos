import { describe, expect, it } from 'vitest';
import { bundleHtmlProject, resolveRelativeVfsPath } from '../projectPreview';

describe('projectPreview bundler', () => {
  it('resolves relative paths and ignores external/data URLs', () => {
    expect(resolveRelativeVfsPath('/home/user/site', './styles.css')).toBe(
      '/home/user/site/styles.css',
    );
    expect(resolveRelativeVfsPath('/home/user/site/pages', '../app.js')).toBe(
      '/home/user/site/app.js',
    );
    expect(resolveRelativeVfsPath('/home/user/site', 'https://cdn.example.com/a.js')).toBeNull();
    expect(resolveRelativeVfsPath('/home/user/site', 'data:image/png;base64,abc')).toBeNull();
  });

  it('inlines relative CSS, JS (escaping script tags), and images while keeping external links', async () => {
    const files: Record<string, string> = {
      '/proj/index.html': `<html><head><link rel="stylesheet" href="./style.css"><link rel="stylesheet" href="https://ext.example/a.css"></head><body><img src="./assets/logo.png"><script src="./app.js"></script></body></html>`,
      '/proj/style.css': 'body { color: cyan; }',
      '/proj/app.js': 'const s = "</script>"; console.log(s);',
    };
    const res = await bundleHtmlProject(
      '/proj/index.html',
      (p) => files[p] ?? null,
      async (p) => (p === '/proj/assets/logo.png' ? 'data:image/png;base64,LOGO' : null),
    );
    expect(res.inlinedCount).toBe(3);
    expect(res.html).toContain('<style data-akos-asset="/proj/style.css">');
    expect(res.html).toContain('body { color: cyan; }');
    expect(res.html).toContain('https://ext.example/a.css');
    expect(res.html).toContain('<\\/script>');
    expect(res.html).toContain('data:image/png;base64,LOGO');
  });
});
