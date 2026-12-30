/**
 * DBML 編輯器（CodeMirror 6）：自訂 StreamLanguage 語法高亮、行跳轉、錯誤標記與 undo 友善替換。
 */
import { EditorState } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, drawSelection, dropCursor, placeholder as placeholderExt,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { StreamLanguage, syntaxHighlighting, HighlightStyle, bracketMatching, indentUnit } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';

const KEYWORDS = new Set(['project', 'table', 'ref', 'enum', 'tablegroup', 'note', 'indexes', 'as']);
const SETTINGS = new Set(['pk', 'primary', 'key', 'not', 'null', 'unique', 'increment', 'default', 'note', 'ref', 'delete', 'update', 'name', 'type', 'headercolor', 'color', 'database_type', 'cascade', 'restrict', 'set', 'no', 'action', 'btree', 'hash']);

const dbmlLanguage = StreamLanguage.define({
  startState: () => ({ inBlockComment: false, inTripleStr: false }),
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.skipTo('*/')) { stream.match('*/'); state.inBlockComment = false; }
      else stream.skipToEnd();
      return 'blockComment';
    }
    if (state.inTripleStr) {
      if (stream.skipTo("'''")) { stream.match("'''"); state.inTripleStr = false; }
      else stream.skipToEnd();
      return 'string';
    }
    if (stream.eatSpace()) return null;
    if (stream.match('//')) { stream.skipToEnd(); return 'lineComment'; }
    if (stream.match('/*')) { state.inBlockComment = true; return 'blockComment'; }
    if (stream.match("'''")) {
      if (stream.skipTo("'''")) { stream.match("'''"); }
      else { stream.skipToEnd(); state.inTripleStr = true; }
      return 'string';
    }
    if (stream.match("'")) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === "'") break;
      }
      return 'string';
    }
    if (stream.match('"')) {
      while (!stream.eol()) {
        const ch = stream.next();
        if (ch === '\\') stream.next();
        else if (ch === '"') break;
      }
      return 'variableName';
    }
    if (stream.match('`')) {
      while (!stream.eol() && stream.next() !== '`') { /* skip */ }
      return 'regexp';
    }
    if (stream.match(/^#[0-9a-fA-F]{3,8}\b/)) return 'number';
    if (stream.match(/^(?:<>|[><\-=:])/)) return 'operator';
    if (stream.match(/^-?\d+(?:\.\d+)?\b/)) return 'number';
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) {
      const low = stream.current().toLowerCase();
      if (KEYWORDS.has(low)) return 'keyword';
      if (SETTINGS.has(low)) return 'attributeName';
      return 'typeName';
    }
    stream.next();
    return null;
  },
});

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: [t.attributeName], color: 'var(--syn-bind)' },
  { tag: [t.typeName], color: 'var(--syn-type)' },
  { tag: [t.variableName], color: 'var(--syn-ident)' },
  { tag: [t.string], color: 'var(--syn-string)' },
  { tag: [t.regexp], color: 'var(--syn-func)' },
  { tag: [t.number], color: 'var(--syn-number)' },
  { tag: [t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.operator], color: 'var(--syn-operator)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--fg)', fontSize: 'var(--editor-font-size, 13px)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--fg-strong)' },
  '.cm-line': { padding: '0 14px 0 8px' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--fg-faint)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--syn-active-line)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--syn-selection)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--syn-match)' },
});

const tabKeys = [
  { key: 'Tab', run: (view) => { if (!view.state.selection.main.empty) return indentMore(view); view.dispatch(view.state.replaceSelection('  '), { scrollIntoView: true, userEvent: 'input' }); return true; } },
  { key: 'Shift-Tab', run: indentLess },
];

export function create(parent, options = {}) {
  const listeners = new Map();
  const fire = (type, e) => { for (const fn of listeners.get(type) || []) fn(e); };
  const extensions = () => [
    keymap.of(Object.entries(options.keys || {}).map(([key, fn]) => ({ key, run: () => { fn(); return true; }, preventDefault: true }))),
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), dropCursor(),
    bracketMatching(), highlightActiveLine(), highlightSelectionMatches(), EditorView.lineWrapping,
    indentUnit.of('  '), EditorState.tabSize.of(2),
    dbmlLanguage, syntaxHighlighting(highlight), theme,
    options.placeholder ? placeholderExt(options.placeholder) : [],
    keymap.of([...tabKeys, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
    EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
    EditorView.updateListener.of((u) => { if (u.docChanged) fire('input', new Event('input')); }),
  ];

  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: options.doc || '', extensions: extensions() }),
  });

  return {
    view,
    get value() { return view.state.doc.toString(); },
    set value(text) {
      view.setState(EditorState.create({ doc: String(text ?? ''), extensions: extensions() }));
    },
    /** 保留 Undo 紀錄的整段替換 */
    replaceAll(text) {
      const next = String(text ?? '');
      if (next === view.state.doc.toString()) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        userEvent: 'input.visual',
      });
    },
    goToLine(lineNo) {
      const n = Math.max(1, Math.min(Number(lineNo) || 1, view.state.doc.lines));
      const line = view.state.doc.line(n);
      view.dispatch({
        selection: { anchor: line.from, head: line.to },
        scrollIntoView: true,
      });
      view.focus();
    },
    focus() { view.focus(); },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
  };
}
