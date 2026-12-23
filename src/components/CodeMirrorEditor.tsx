import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';

export interface CodeMirrorHandle {
  openSearch: () => void;
  focus: () => void;
}

interface CodeMirrorEditorProps {
  value: string;
  fileName: string;
  theme: 'dark' | 'light';
  wrap: boolean;
  showLineNumbers?: boolean;
  tabSize?: number;
  onChange: (next: string) => void;
  onSave?: () => void;
}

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

async function loadLanguageForFile(name: string): Promise<Extension> {
  const lower = name.toLowerCase();
  if (/\.(ts|tsx)$/.test(lower)) {
    const { javascript } = await import('@codemirror/lang-javascript');
    return javascript({ typescript: true, jsx: lower.endsWith('.tsx') });
  }
  if (/\.(js|mjs|cjs|jsx)$/.test(lower)) {
    const { javascript } = await import('@codemirror/lang-javascript');
    return javascript({ jsx: lower.endsWith('.jsx') });
  }
  if (lower.endsWith('.py')) {
    const { python } = await import('@codemirror/lang-python');
    return python();
  }
  if (/\.(c|h|cpp|cc|hpp)$/.test(lower)) {
    const { cpp } = await import('@codemirror/lang-cpp');
    return cpp();
  }
  if (/\.(html|htm|svg|xml)$/.test(lower)) {
    const { html } = await import('@codemirror/lang-html');
    return html();
  }
  if (/\.(css|scss)$/.test(lower)) {
    const { css } = await import('@codemirror/lang-css');
    return css();
  }
  if (lower.endsWith('.json')) {
    const { json } = await import('@codemirror/lang-json');
    return json();
  }
  if (/\.(md|markdown)$/.test(lower)) {
    const { markdown } = await import('@codemirror/lang-markdown');
    return markdown();
  }
  return [];
}

export const CodeMirrorEditor = forwardRef<CodeMirrorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
    { value, fileName, theme, wrap, showLineNumbers = true, tabSize = 2, onChange, onSave },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSave);
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;

    const langComp = useRef(new Compartment());
    const themeComp = useRef(new Compartment());
    const wrapComp = useRef(new Compartment());
    const gutterComp = useRef(new Compartment());
    const indentComp = useRef(new Compartment());

    useImperativeHandle(ref, () => ({
      openSearch: () => {
        if (viewRef.current) {
          openSearchPanel(viewRef.current);
          viewRef.current.focus();
        }
      },
      focus: () => viewRef.current?.focus(),
    }));

    useEffect(() => {
      const parent = containerRef.current;
      if (!parent) return;

      const state = EditorState.create({
        doc: value,
        extensions: [
          gutterComp.current.of(showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
          foldGutter(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          history(),
          search({ top: true }),
          indentComp.current.of([
            EditorState.tabSize.of(tabSize),
            indentUnit.of(' '.repeat(Math.max(1, tabSize))),
          ]),
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                onSaveRef.current?.();
                return true;
              },
            },
            indentWithTab,
            ...searchKeymap,
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          langComp.current.of([]),
          themeComp.current.of(
            theme === 'dark' ? oneDark : syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          ),
          wrapComp.current.of(wrap ? EditorView.lineWrapping : []),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      });

      const view = new EditorView({ state, parent });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync external value changes (switching tabs, opening file) without breaking undo unnecessarily
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const cur = view.state.doc.toString();
      if (cur !== value) {
        view.dispatch({
          changes: { from: 0, to: cur.length, insert: value },
        });
      }
    }, [value]);

    // Lazy-load language grammar per file extension so unused parsers stay out of the main bundle
    useEffect(() => {
      let cancelled = false;
      void loadLanguageForFile(fileName).then((ext) => {
        if (cancelled) return;
        viewRef.current?.dispatch({
          effects: langComp.current.reconfigure(ext),
        });
      });
      return () => {
        cancelled = true;
      };
    }, [fileName]);

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: themeComp.current.reconfigure(
          theme === 'dark' ? oneDark : syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        ),
      });
    }, [theme]);

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: wrapComp.current.reconfigure(wrap ? EditorView.lineWrapping : []),
      });
    }, [wrap]);

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: gutterComp.current.reconfigure(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : [],
        ),
      });
    }, [showLineNumbers]);

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: indentComp.current.reconfigure([
          EditorState.tabSize.of(tabSize),
          indentUnit.of(' '.repeat(Math.max(1, tabSize))),
        ]),
      });
    }, [tabSize]);

    return <div ref={containerRef} className="cm-host" />;
  },
);
