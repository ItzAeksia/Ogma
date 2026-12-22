import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine } from '@codemirror/view';
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { search, searchKeymap, openSearchPanel, closeSearchPanel, searchPanelOpen } from '@codemirror/search';
import { markdown, markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle, indentUnit } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

const style = HighlightStyle.define([
  { tag: t.heading1, class: 'e-h1' }, { tag: t.heading, class: 'e-h' }, { tag: t.strong, class: 'e-strong' }, { tag: t.emphasis, class: 'e-em' },
  { tag: t.strikethrough, class: 'e-strike' }, { tag: [t.link, t.url], class: 'e-link' }, { tag: t.monospace, class: 'e-code' },
  { tag: t.quote, class: 'e-quote' }, { tag: [t.processingInstruction, t.contentSeparator, t.list, t.labelName], class: 'e-mark' }, { tag: t.comment, class: 'e-dim' },
]);
const writable = new Compartment();

export function createEditor(parent, { text, readOnly, onchange }) {
  const eol = /\r\n/.test(text) ? '\r\n' : /\r/.test(text) && !/\n/.test(text) ? '\r' : '\n';
  const lock = (ro) => [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(), history(), drawSelection(), highlightActiveLine(), EditorView.lineWrapping, indentUnit.of('  '),
        markdown({ base: markdownLanguage, addKeymap: false }), syntaxHighlighting(style), search({ top: true }),
        keymap.of([...markdownKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        writable.of(lock(readOnly)),
        EditorView.contentAttributes.of({ autocapitalize: 'sentences', autocorrect: 'on', spellcheck: 'true', 'aria-label': 'Markdown source' }),
        EditorView.updateListener.of((u) => { if (u.docChanged || u.selectionSet) onchange(u.docChanged); }),
      ],
    }),
  });

  const wrap = (a, b = a, hint = 'text') => {
    const { from, to } = view.state.selection.main;
    const sel = view.state.sliceDoc(from, to);
    const around = view.state.sliceDoc(from - a.length, from) === a && view.state.sliceDoc(to, to + b.length) === b;
    if (around) view.dispatch({ changes: [{ from: from - a.length, to: from }, { from: to, to: to + b.length }], userEvent: 'input' });
    else {
      const body = sel || hint;
      view.dispatch({ changes: { from, to, insert: a + body + b }, selection: { anchor: from + a.length, head: from + a.length + body.length }, userEvent: 'input' });
    }
    view.focus();
  };
  const lines = (fn) => {
    const { from, to } = view.state.selection.main;
    const first = view.state.doc.lineAt(from).number, last = view.state.doc.lineAt(to).number;
    const changes = [];
    for (let n = first; n <= last; n++) {
      const l = view.state.doc.line(n);
      const next = fn(l.text, n - first);
      if (next !== l.text) changes.push({ from: l.from, to: l.to, insert: next });
    }
    const set = view.state.changes(changes);
    view.dispatch({ changes: set, selection: { anchor: set.mapPos(to, 1) }, userEvent: 'input' });
    view.focus();
  };
  const block = (text, caret) => {
    const { to } = view.state.selection.main;
    const l = view.state.doc.lineAt(to);
    const lead = l.text.trim() ? '\n\n' : '';
    view.dispatch({ changes: { from: l.to, insert: lead + text }, selection: { anchor: l.to + lead.length + caret }, userEvent: 'input', scrollIntoView: true });
    view.focus();
  };

  return {
    view,
    text: () => view.state.sliceDoc().replace(/\n/g, eol),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
    setReadOnly: (ro) => view.dispatch({ effects: writable.reconfigure(lock(ro)) }),
    undo: () => { undo(view); view.focus(); }, redo: () => { redo(view); view.focus(); },
    canUndo: () => undoDepth(view.state) > 0, canRedo: () => redoDepth(view.state) > 0,
    find: () => (searchPanelOpen(view.state) ? closeSearchPanel(view) : openSearchPanel(view)),
    closeFind: () => searchPanelOpen(view.state) && closeSearchPanel(view),
    topLine: () => view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from).number - 1,
    goLine: (n) => {
      const l = view.state.doc.line(Math.min(Math.max(1, n + 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 12 }) });
    },
    insert: (text, caret) => { const { from, to } = view.state.selection.main; view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + caret }, userEvent: 'input', scrollIntoView: true }); view.focus(); },
    bold: () => wrap('**'), italic: () => wrap('*'), strike: () => wrap('~~'), code: () => wrap('`', '`', 'code'),
    link: () => wrap('[', '](https://)', 'link text'),
    heading: () => lines((s) => { const m = /^(#{0,6})\s*(.*)$/.exec(s); const n = m[1].length; return n >= 4 ? m[2] : `${'#'.repeat(n + 1)} ${m[2]}`; }),
    bullet: () => lines((s) => (/^\s*[-*+] /.test(s) ? s.replace(/^(\s*)[-*+] /, '$1') : s.replace(/^(\s*)/, '$1- '))),
    number: () => lines((s, i) => (/^\s*\d+\. /.test(s) ? s.replace(/^(\s*)\d+\. /, '$1') : s.replace(/^(\s*)/, `$1${i + 1}. `))),
    task: () => lines((s) => (/^\s*[-*+] \[[ xX]\] /.test(s) ? s.replace(/^(\s*)[-*+] \[[ xX]\] /, '$1') : s.replace(/^(\s*)(?:[-*+] )?/, '$1- [ ] '))),
    quote: () => lines((s) => (/^> ?/.test(s) ? s.replace(/^> ?/, '') : `> ${s}`)),
    table: () => block('| Column | Column |\n| --- | --- |\n|  |  |\n', 2),
    fence: () => block('```\n\n```\n', 4),
  };
}
