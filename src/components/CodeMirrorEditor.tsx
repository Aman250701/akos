import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { cpp } from '@codemirror/lang-cpp';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { bracketMatching, defaultHighlightStyle, foldGutter, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';

export interface CodeMirrorHandle {
  openSearch: () => void;
  focus: () => void;
}

interface CodeMirrorEditorProps {
  value: string;
  fileName: string;
  theme: 'dark' | 'light';
  wrap: boolean;
  onChange: (next: string) => void;
  onSave?: () => void;
}

function languageForFile(name: string): Extension {
  const lower = name.toLowerCase();
  if (/\.(ts|tsx)$/.test(lower)) return javascript({ typescript: true, jsx: lower.endsWith('.tsx') });
  if (/\.(js|mjs|cjs|jsx)$/.test(lower)) return javascript({ jsx: lower.endsWith('.jsx') });
  if (lower.endsWith('.py')) return python();
  if (/\.(c|h|cpp|cc|hpp)$/.test(lower)) return cpp();
  if (/\.(html|htm|svg|xml)$/.test(lower)) return html();
  if (/\.(css|scss)$/.test(lower)) return css();
  if (lower.endsWith('.json')) return json();
  if (/\.(md|markdown)$/.test(lower)) return markdown();
  return [];
}

export const CodeMirrorEditor = forwardRef<CodeMirrorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor({ value, fileName, theme, wrap, onChange, onSave }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const onSaveRef = useRef(onSave);
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;

    const langComp = useRef(new Compartment());
    const themeComp = useRef(new Compartment());
    const wrapComp = useRef(new Compartment());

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
          lineNumbers(),
          highlightActiveLineGutter(),
          foldGutter(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          history(),
          search({ top: true }),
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
          langComp.current.of(languageForFile(fileName)),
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

    useEffect(() => {
      viewRef.current?.dispatch({
        effects: langComp.current.reconfigure(languageForFile(fileName)),
      });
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

    return <div ref={containerRef} className="cm-host" />;
  },
);
