import { useMemo, type ReactNode } from 'react';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const tok = match[0];
    if (tok.startsWith('**')) nodes.push(<strong key={key++}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith('`')) nodes.push(<code key={key++}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('*')) nodes.push(<em key={key++}>{tok.slice(1, -1)}</em>);
    last = regex.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function MarkdownPreview({ source }: { source: string }) {
  const blocks = useMemo(() => {
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    const out: ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          <pre key={key++} className="md-code">
            <code>{codeLines.join('\n')}</code>
          </pre>,
        );
        continue;
      }

      if (/^#{1,4}\s/.test(line)) {
        const level = line.match(/^#+/)?.[0].length ?? 1;
        const text = line.slice(level + 1);
        if (level === 1) out.push(<h1 key={key++}>{renderInline(text)}</h1>);
        else if (level === 2) out.push(<h2 key={key++}>{renderInline(text)}</h2>);
        else if (level === 3) out.push(<h3 key={key++}>{renderInline(text)}</h3>);
        else out.push(<h4 key={key++}>{renderInline(text)}</h4>);
        i += 1;
        continue;
      }

      if (line.includes('|') && lines[i + 1]?.trim().startsWith('|')) {
        const tableLines: string[] = [];
        while (i < lines.length && lines[i].includes('|')) {
          tableLines.push(lines[i]);
          i += 1;
        }
        const parseRow = (r: string) =>
          r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseRow(tableLines[0] ?? '');
        const rows = tableLines
          .slice(2)
          .filter((r) => !/^[\s|:-]+$/.test(r))
          .map(parseRow);
        out.push(
          <table key={key++} className="md-table">
            <thead>
              <tr>{headers.map((h, idx) => <th key={idx}>{renderInline(h)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx}>{r.map((c, cIdx) => <td key={cIdx}>{renderInline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>,
        );
        continue;
      }

      if (/^[-*]\s/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s/.test(lines[i])) {
          items.push(lines[i].replace(/^[-*]\s/, ''));
          i += 1;
        }
        out.push(<ul key={key++}>{items.map((it, idx) => <li key={idx}>{renderInline(it)}</li>)}</ul>);
        continue;
      }

      if (line.trim() === '') {
        i += 1;
        continue;
      }

      out.push(<p key={key++}>{renderInline(line)}</p>);
      i += 1;
    }

    return out;
  }, [source]);

  return <div className="md-preview">{blocks}</div>;
}
