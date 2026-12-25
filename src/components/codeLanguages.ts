export function detectLanguageLabel(name: string): string {
  const lower = name.toLowerCase();
  if (/\.(ts|tsx)$/.test(lower)) return 'TypeScript';
  if (/\.(js|mjs|cjs|jsx)$/.test(lower)) return 'JavaScript';
  if (lower.endsWith('.py')) return 'Python';
  if (/\.(c|h|cpp|cc|hpp)$/.test(lower)) return 'C/C++';
  if (/\.(html|htm|svg|xml)$/.test(lower)) return 'HTML/XML';
  if (/\.(css|scss)$/.test(lower)) return 'CSS';
  if (lower.endsWith('.json')) return 'JSON';
  if (/\.(md|markdown)$/.test(lower)) return 'Markdown';
  if (/\.(sh|bash|zsh)$/.test(lower)) return 'Shell';
  return 'Plain Text';
}
