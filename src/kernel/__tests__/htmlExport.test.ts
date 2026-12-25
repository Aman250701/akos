import { describe, expect, it } from 'vitest';
import { buildStandaloneHtmlDoc, markdownToStandaloneHtml } from '../htmlExport';

describe('htmlExport', () => {
  it('escapes closing script and style tags inside standalone HTML exports', () => {
    const html = buildStandaloneHtmlDoc({
      title: 'Demo <Page>',
      bodyHtml: '<main>Hi</main>',
      css: 'body{}</style><script>alert(1)',
      js: 'console.log("</script>")',
    });
    expect(html).toContain('<title>Demo &lt;Page&gt;</title>');
    expect(html).not.toContain('</style><script>alert(1)');
    expect(html).toContain('<\\/style>');
    expect(html).toContain('<\\/script>');
  });

  it('converts Markdown headings, lists, and code blocks cleanly', () => {
    const html = markdownToStandaloneHtml('Notes', '# Title\n\n- item **one**\n\n```js\nconst x = "<y>";\n```');
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<li>item <strong>one</strong></li>');
    expect(html).toContain('&lt;y&gt;');
  });
});
