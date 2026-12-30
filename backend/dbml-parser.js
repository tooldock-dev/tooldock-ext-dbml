'use strict';
/**
 * DBML 詞法分析器、遞迴下降解析器、序列化器與 AST 修改輔助函式（純 JS，零相依）。
 * 支援：Project, Table (as alias, headercolor, columns, indexes, Note), Ref (行內、獨立、區塊與複合鍵),
 * Enum, TableGroup, Note, 單行/多行註解, 三引號多行字串, 反引號預設運算式。
 * 每個節點都保留精確的 loc: { start, end, line, col } 供雙向定位與錯誤提示。
 */

function tableKey(schema, name) {
  return schema ? `${schema}.${name}` : String(name || '');
}

function unescapeStr(raw) {
  return raw.replace(/\\(['"\\nrt])/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    if (ch === 't') return '\t';
    return ch;
  });
}

function tokenize(src) {
  const s = String(src || '');
  const tokens = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = s.length;

  const advance = (count = 1) => {
    for (let k = 0; k < count && i < n; k++) {
      if (s[i] === '\n') { line++; col = 1; } else col++;
      i++;
    }
  };

  while (i < n) {
    const c = s[i];
    const nx = s[i + 1];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      advance(1);
      continue;
    }
    if (c === '/' && nx === '/') {
      while (i < n && s[i] !== '\n') advance(1);
      continue;
    }
    if (c === '/' && nx === '*') {
      advance(2);
      while (i < n && !(s[i] === '*' && s[i + 1] === '/')) advance(1);
      if (i < n) advance(2);
      continue;
    }
    const start = i;
    const sLine = line;
    const sCol = col;

    // 三引號多行字串 '''...'''
    if (c === "'" && nx === "'" && s[i + 2] === "'") {
      advance(3);
      let val = '';
      while (i < n && !(s[i] === "'" && s[i + 1] === "'" && s[i + 2] === "'")) {
        if (s[i] === '\\' && i + 1 < n) { val += s[i] + s[i + 1]; advance(2); }
        else { val += s[i]; advance(1); }
      }
      if (i < n) advance(3);
      tokens.push({ t: 'str', v: unescapeStr(val), multiline: true, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 單引號字串
    if (c === "'") {
      advance(1);
      let val = '';
      while (i < n && s[i] !== "'") {
        if (s[i] === '\\' && i + 1 < n) { val += s[i] + s[i + 1]; advance(2); }
        else if (s[i] === "'" && s[i + 1] === "'") { val += "'"; advance(2); }
        else { val += s[i]; advance(1); }
      }
      if (i < n) advance(1);
      tokens.push({ t: 'str', v: unescapeStr(val), multiline: false, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 雙引號識別字
    if (c === '"') {
      advance(1);
      let val = '';
      while (i < n && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < n) { val += s[i + 1]; advance(2); }
        else { val += s[i]; advance(1); }
      }
      if (i < n) advance(1);
      tokens.push({ t: 'qident', v: val, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 反引號運算式
    if (c === '`') {
      advance(1);
      let val = '';
      while (i < n && s[i] !== '`') {
        val += s[i]; advance(1);
      }
      if (i < n) advance(1);
      tokens.push({ t: 'expr', v: val, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 雙字元符號 <>
    if (c === '<' && nx === '>') {
      advance(2);
      tokens.push({ t: 'sym', v: '<>', start, end: i, line: sLine, col: sCol });
      continue;
    }
    if ('{}[](),.:;><-=*'.includes(c)) {
      advance(1);
      tokens.push({ t: 'sym', v: c, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 顏色代碼 #abc123 或識別字/數字
    if (c === '#' || /[A-Za-z0-9_$\u0080-\uffff]/.test(c)) {
      let val = '';
      while (i < n && /[A-Za-z0-9_$\u0080-\uffff#]/.test(s[i])) {
        val += s[i]; advance(1);
      }
      tokens.push({ t: 'word', v: val, start, end: i, line: sLine, col: sCol });
      continue;
    }
    // 其他未知符號
    advance(1);
    tokens.push({ t: 'sym', v: c, start, end: i, line: sLine, col: sCol });
  }
  return tokens;
}

function parseDbml(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const errors = [];
  const ast = {
    project: null,
    tables: [],
    refs: [],
    enums: [],
    tableGroups: [],
    notes: [],
    errors,
  };

  const peek = (offset = 0) => tokens[pos + offset] || null;
  const next = () => tokens[pos++] || null;
  const isKw = (tok, kw) => tok && tok.t === 'word' && tok.v.toLowerCase() === kw.toLowerCase();
  const isSym = (tok, sym) => tok && tok.t === 'sym' && tok.v === sym;
  const locOf = (t) => (t ? { start: t.start, end: t.end, line: t.line, col: t.col } : { start: 0, end: 0, line: 1, col: 1 });
  const pushErr = (tok, message) => {
    const l = locOf(tok || peek(-1));
    errors.push({ message, line: l.line, col: l.col, start: l.start, end: l.end });
  };

  function readName() {
    const t = peek();
    if (!t || (t.t !== 'word' && t.t !== 'qident' && t.t !== 'str')) return null;
    next();
    return t.v;
  }

  function readQualifiedName() {
    const first = readName();
    if (first === null) return null;
    if (isSym(peek(), '.')) {
      next();
      const second = readName();
      if (second === null) return { schema: '', name: first };
      return { schema: first, name: second };
    }
    return { schema: '', name: first };
  }

  function readEndpoint() {
    const a = readName();
    if (a === null) return null;
    let parts = [a];
    while (isSym(peek(), '.')) {
      next();
      if (isSym(peek(), '(')) {
        next();
        const cols = [];
        while (peek() && !isSym(peek(), ')')) {
          const cn = readName();
          if (cn !== null) cols.push(cn);
          if (isSym(peek(), ',')) next();
          else if (!isSym(peek(), ')')) break;
        }
        if (isSym(peek(), ')')) next();
        if (parts.length === 2) return { schema: parts[0], table: parts[1], columns: cols };
        return { schema: '', table: parts[0], columns: cols };
      }
      const seg = readName();
      if (seg === null) break;
      parts.push(seg);
    }
    if (parts.length >= 3) return { schema: parts[0], table: parts[1], columns: [parts[2]] };
    if (parts.length === 2) return { schema: '', table: parts[0], columns: [parts[1]] };
    return { schema: '', table: parts[0], columns: [] };
  }

  function readSettingValue() {
    const t = peek();
    if (!t) return '';
    if (t.t === 'str') { next(); return t.v; }
    if (t.t === 'expr') { next(); return `\`${t.v}\``; }
    if (t.t === 'qident') { next(); return t.v; }
    if (isSym(t, '-') && peek(1) && peek(1).t === 'word') {
      next();
      return `-${next().v}`;
    }
    // 支援多字值（如 set null / no action）
    if (t.t === 'word') {
      let val = next().v;
      if (val.toLowerCase() === 'set' && peek() && peek().t === 'word') val += ` ${next().v}`;
      else if (val.toLowerCase() === 'no' && isKw(peek(), 'action')) val += ` ${next().v}`;
      return val;
    }
    return '';
  }

  function parseSettings(ownerTable, ownerCol) {
    const s = { raw: {} };
    if (!isSym(peek(), '[')) return s;
    next(); // '['
    while (peek() && !isSym(peek(), ']')) {
      const tok = peek();
      if (isSym(tok, ',')) { next(); continue; }
      const key = readName();
      if (!key) { next(); continue; }
      const kl = key.toLowerCase();
      if (isSym(peek(), ':')) {
        next();
        if (kl === 'ref') {
          const relTok = peek();
          let rel = '>';
          if (relTok && relTok.t === 'sym' && ['>', '<', '-', '<>'].includes(relTok.v)) {
            rel = next().v;
          }
          const ep = readEndpoint();
          if (ep && ownerTable && ownerCol) {
            const left = { schema: ownerTable.schema, table: ownerTable.name, columns: [ownerCol.name] };
            ast.refs.push({
              name: '',
              relation: rel,
              from: left,
              to: ep,
              onDelete: '',
              onUpdate: '',
              inline: true,
              loc: locOf(tok),
            });
          }
          s.ref = { relation: rel, to: ep };
        } else if (kl === 'default') {
          const t = peek();
          if (t && t.t === 'expr') { s.default = `\`${next().v}\``; s.defaultIsExpr = true; }
          else if (t && t.t === 'str') { s.default = next().v; s.defaultIsString = true; }
          else { s.default = readSettingValue(); }
        } else if (kl === 'note') {
          s.note = readSettingValue();
        } else if (kl === 'name') {
          s.name = readSettingValue();
        } else if (kl === 'type') {
          s.type = readSettingValue();
        } else if (kl === 'delete') {
          s.onDelete = readSettingValue().toLowerCase();
        } else if (kl === 'update') {
          s.onUpdate = readSettingValue().toLowerCase();
        } else if (kl === 'headercolor' || kl === 'color') {
          s.color = readSettingValue();
        } else {
          s.raw[key] = readSettingValue();
        }
      } else {
        if (kl === 'pk' || (kl === 'primary' && isKw(peek(), 'key'))) {
          if (kl === 'primary') next();
          s.pk = true;
        } else if (kl === 'not' && isKw(peek(), 'null')) {
          next();
          s.notNull = true;
        } else if (kl === 'null') {
          s.notNull = false;
        } else if (kl === 'unique') {
          s.unique = true;
        } else if (kl === 'increment') {
          s.increment = true;
        } else {
          s.raw[key] = true;
        }
      }
      if (isSym(peek(), ',')) next();
    }
    if (isSym(peek(), ']')) next();
    return s;
  }

  function skipBlock() {
    if (!isSym(peek(), '{')) return;
    let depth = 0;
    while (peek()) {
      const t = next();
      if (isSym(t, '{')) depth++;
      else if (isSym(t, '}')) { depth--; if (depth === 0) break; }
    }
  }

  function parseProject(startTok) {
    let name = '';
    if (peek() && !isSym(peek(), '{')) name = readName() || '';
    const proj = { name, database_type: '', note: '', settings: {}, loc: locOf(startTok) };
    if (!isSym(peek(), '{')) { pushErr(peek(), 'Project 缺少 {'); return; }
    next();
    while (peek() && !isSym(peek(), '}')) {
      const k = readName();
      if (!k) { next(); continue; }
      if (isSym(peek(), ':')) next();
      const v = readSettingValue();
      if (k.toLowerCase() === 'database_type') proj.database_type = v;
      else if (k.toLowerCase() === 'note') proj.note = v;
      else proj.settings[k] = v;
    }
    if (isSym(peek(), '}')) next();
    ast.project = proj;
  }

  function parseIndexes(table) {
    if (!isSym(peek(), '{')) { pushErr(peek(), 'indexes 缺少 {'); return; }
    next();
    while (peek() && !isSym(peek(), '}')) {
      const startTok = peek();
      const cols = [];
      if (isSym(peek(), '(')) {
        next();
        while (peek() && !isSym(peek(), ')')) {
          const cn = readName();
          if (cn !== null) cols.push(cn);
          if (isSym(peek(), ',')) next();
          else if (!isSym(peek(), ')')) break;
        }
        if (isSym(peek(), ')')) next();
      } else {
        const cn = readName();
        if (cn !== null) cols.push(cn);
      }
      const s = parseSettings();
      if (cols.length) {
        table.indexes.push({
          columns: cols,
          pk: !!s.pk,
          unique: !!s.unique,
          name: s.name || '',
          type: s.type || '',
          note: s.note || '',
          loc: locOf(startTok),
        });
      }
    }
    if (isSym(peek(), '}')) next();
  }

  function parseTable(startTok) {
    const qn = readQualifiedName();
    if (!qn) { pushErr(peek(), 'Table 缺少名稱'); return; }
    let alias = '';
    if (isKw(peek(), 'as')) { next(); alias = readName() || ''; }
    const tblSettings = parseSettings();
    const table = {
      schema: qn.schema,
      name: qn.name,
      alias,
      headerColor: tblSettings.color || '',
      note: '',
      columns: [],
      indexes: [],
      loc: locOf(startTok),
    };
    if (!isSym(peek(), '{')) { pushErr(peek(), `Table "${qn.name}" 缺少 {`); return; }
    next();
    while (peek() && !isSym(peek(), '}')) {
      const tok = peek();
      if (isKw(tok, 'indexes') && isSym(peek(1), '{')) {
        next();
        parseIndexes(table);
        continue;
      }
      if (isKw(tok, 'note') && (isSym(peek(1), ':') || isSym(peek(1), '{'))) {
        next();
        if (isSym(peek(), ':')) { next(); table.note = readSettingValue(); }
        else { next(); table.note = readSettingValue(); if (isSym(peek(), '}')) next(); }
        continue;
      }
      const colName = readName();
      if (!colName) { next(); continue; }
      // 欄位型別：可能是 WORD, "quoted type", WORD(10, 2), WORD[]
      let colType = '';
      const tTok = peek();
      if (tTok && (tTok.t === 'word' || tTok.t === 'qident')) {
        colType = next().v;
        if (isSym(peek(), '(')) {
          colType += next().v;
          while (peek() && !isSym(peek(), ')')) {
            colType += next().v;
          }
          if (isSym(peek(), ')')) colType += next().v;
        }
        if (isSym(peek(), '[') && isSym(peek(1), ']')) {
          colType += next().v + next().v;
        }
      }
      const col = {
        name: colName,
        type: colType || 'TEXT',
        pk: false,
        notNull: false,
        unique: false,
        increment: false,
        default: undefined,
        defaultIsString: false,
        defaultIsExpr: false,
        note: '',
        loc: locOf(tok),
      };
      const cs = parseSettings(table, col);
      col.pk = !!cs.pk;
      col.notNull = !!cs.notNull;
      col.unique = !!cs.unique;
      col.increment = !!cs.increment;
      if (cs.default !== undefined) {
        col.default = cs.default;
        col.defaultIsString = !!cs.defaultIsString;
        col.defaultIsExpr = !!cs.defaultIsExpr;
      }
      col.note = cs.note || '';
      table.columns.push(col);
    }
    if (isSym(peek(), '}')) next();
    ast.tables.push(table);
  }

  function parseRefBody(startTok, name) {
    const from = readEndpoint();
    const relTok = peek();
    if (!relTok || relTok.t !== 'sym' || !['>', '<', '-', '<>'].includes(relTok.v)) {
      pushErr(relTok, 'Ref 缺少關聯符號（>、<、- 或 <>）');
      return;
    }
    const relation = next().v;
    const to = readEndpoint();
    const s = parseSettings();
    if (from && to) {
      ast.refs.push({
        name: name || '',
        relation,
        from,
        to,
        onDelete: s.onDelete || '',
        onUpdate: s.onUpdate || '',
        inline: false,
        loc: locOf(startTok),
      });
    }
  }

  function parseRef(startTok) {
    let name = '';
    if (peek() && !isSym(peek(), ':') && !isSym(peek(), '{')) {
      name = readName() || '';
    }
    if (isSym(peek(), ':')) {
      next();
      parseRefBody(startTok, name);
    } else if (isSym(peek(), '{')) {
      next();
      while (peek() && !isSym(peek(), '}')) {
        parseRefBody(peek(), name);
      }
      if (isSym(peek(), '}')) next();
    } else {
      pushErr(peek(), 'Ref 語法錯誤，應為 Ref: A.b > C.d 或 Ref { ... }');
    }
  }

  function parseEnum(startTok) {
    const qn = readQualifiedName();
    if (!qn) { pushErr(peek(), 'Enum 缺少名稱'); return; }
    const en = { schema: qn.schema, name: qn.name, values: [], loc: locOf(startTok) };
    if (!isSym(peek(), '{')) { pushErr(peek(), `Enum "${qn.name}" 缺少 {`); return; }
    next();
    while (peek() && !isSym(peek(), '}')) {
      const vt = peek();
      const val = readName();
      if (!val) { next(); continue; }
      const s = parseSettings();
      en.values.push({ name: val, note: s.note || '', loc: locOf(vt) });
    }
    if (isSym(peek(), '}')) next();
    ast.enums.push(en);
  }

  function parseTableGroup(startTok) {
    const name = readName() || '';
    const s = parseSettings();
    const tg = { name, color: s.color || '', tables: [], loc: locOf(startTok) };
    if (!isSym(peek(), '{')) { pushErr(peek(), `TableGroup "${name}" 缺少 {`); return; }
    next();
    while (peek() && !isSym(peek(), '}')) {
      const qn = readQualifiedName();
      if (!qn) { next(); continue; }
      tg.tables.push(tableKey(qn.schema, qn.name));
    }
    if (isSym(peek(), '}')) next();
    ast.tableGroups.push(tg);
  }

  function parseNote(startTok) {
    const name = readName() || '';
    let content = '';
    if (isSym(peek(), '{')) {
      next();
      content = readSettingValue();
      if (isSym(peek(), '}')) next();
    }
    ast.notes.push({ name, content, loc: locOf(startTok) });
  }

  while (peek()) {
    const tok = peek();
    if (isKw(tok, 'project')) { next(); parseProject(tok); }
    else if (isKw(tok, 'table')) { next(); parseTable(tok); }
    else if (isKw(tok, 'ref')) { next(); parseRef(tok); }
    else if (isKw(tok, 'enum')) { next(); parseEnum(tok); }
    else if (isKw(tok, 'tablegroup')) { next(); parseTableGroup(tok); }
    else if (isKw(tok, 'note')) { next(); parseNote(tok); }
    else {
      pushErr(tok, `無法識別的頂層關鍵字：${tok.v}`);
      next();
      if (isSym(peek(), '{')) skipBlock();
    }
  }

  // 解析 alias → tableKey 對照，並將 Ref 中使用 alias 的端點正規化
  const aliasMap = new Map();
  for (const t of ast.tables) {
    const full = tableKey(t.schema, t.name);
    if (t.alias) aliasMap.set(t.alias.toLowerCase(), { schema: t.schema, name: t.name });
    aliasMap.set(full.toLowerCase(), { schema: t.schema, name: t.name });
    aliasMap.set(t.name.toLowerCase(), { schema: t.schema, name: t.name });
  }
  const normEp = (ep) => {
    const key = ep.schema ? `${ep.schema}.${ep.table}` : ep.table;
    const hit = aliasMap.get(key.toLowerCase());
    if (hit && !ep.schema) { ep.schema = hit.schema; ep.table = hit.name; }
  };
  for (const r of ast.refs) { normEp(r.from); normEp(r.to); }

  return ast;
}

/* ───────── 序列化（格式化與視覺化編輯同步回 DBML） ───────── */

const fmtIdent = (s) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(s)) ? String(s) : `"${String(s).replace(/"/g, '\\"')}"`);
const fmtQual = (schema, name) => (schema ? `${fmtIdent(schema)}.${fmtIdent(name)}` : fmtIdent(name));
const fmtNote = (s) => {
  const t = String(s).replace(/\r\n?/g, '\n');
  if (t.includes('\n')) return `'''${t.replace(/'''/g, "\\'\\'\\'")}'''`;
  return `'${t.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
};
const fmtType = (t) => (/^[A-Za-z_]\w*(\(\d+(\s*,\s*\d+)?\))?(\[\])?$/.test(String(t)) ? String(t) : fmtIdent(t));
const fmtCols = (cols) => (cols.length === 1 ? fmtIdent(cols[0]) : `(${cols.map(fmtIdent).join(', ')})`);

function serializeDbml(ast) {
  const blocks = [];
  if (ast.project) {
    const lines = [];
    if (ast.project.database_type) lines.push(`  database_type: ${fmtNote(ast.project.database_type)}`);
    if (ast.project.note) lines.push(`  Note: ${fmtNote(ast.project.note)}`);
    for (const [k, v] of Object.entries(ast.project.settings || {})) lines.push(`  ${k}: ${fmtNote(v)}`);
    blocks.push(`Project ${ast.project.name ? `${fmtIdent(ast.project.name)} ` : ''}{\n${lines.join('\n')}\n}`);
  }
  for (const en of ast.enums || []) {
    const lines = en.values.map((v) => `  ${fmtIdent(v.name)}${v.note ? ` [note: ${fmtNote(v.note)}]` : ''}`);
    blocks.push(`Enum ${fmtQual(en.schema, en.name)} {\n${lines.join('\n')}\n}`);
  }
  for (const t of ast.tables || []) {
    const lines = t.columns.map((c) => {
      const s = [];
      if (c.pk) s.push('pk');
      if (c.increment) s.push('increment');
      if (c.notNull) s.push('not null');
      if (c.unique) s.push('unique');
      if (c.default !== undefined && c.default !== '') {
        const d = String(c.default);
        if (c.defaultIsExpr || d.startsWith('`')) s.push(`default: ${d.startsWith('`') ? d : `\`${d}\``}`);
        else if (!c.defaultIsString && /^-?\d+(\.\d+)?$/.test(d)) s.push(`default: ${d}`);
        else if (!c.defaultIsString && /^(true|false|null)$/i.test(d)) s.push(`default: ${d.toLowerCase()}`);
        else s.push(`default: ${fmtNote(d)}`);
      }
      if (c.note) s.push(`note: ${fmtNote(c.note)}`);
      return `  ${fmtIdent(c.name)} ${fmtType(c.type)}${s.length ? ` [${s.join(', ')}]` : ''}`;
    });
    if (t.indexes && t.indexes.length) {
      lines.push('', '  indexes {');
      for (const idx of t.indexes) {
        const opts = [];
        if (idx.pk) opts.push('pk');
        if (idx.unique) opts.push('unique');
        if (idx.name) opts.push(`name: ${fmtNote(idx.name)}`);
        if (idx.type) opts.push(`type: ${idx.type}`);
        if (idx.note) opts.push(`note: ${fmtNote(idx.note)}`);
        lines.push(`    ${fmtCols(idx.columns)}${opts.length ? ` [${opts.join(', ')}]` : ''}`);
      }
      lines.push('  }');
    }
    if (t.note) lines.push('', `  Note: ${fmtNote(t.note)}`);
    const header = `Table ${fmtQual(t.schema, t.name)}${t.alias ? ` as ${fmtIdent(t.alias)}` : ''}${t.headerColor ? ` [headercolor: ${t.headerColor}]` : ''}`;
    blocks.push(`${header} {\n${lines.join('\n')}\n}`);
  }
  for (const tg of ast.tableGroups || []) {
    const hdr = `TableGroup ${fmtIdent(tg.name)}${tg.color ? ` [color: ${tg.color}]` : ''}`;
    blocks.push(`${hdr} {\n${tg.tables.map((x) => `  ${x}`).join('\n')}\n}`);
  }
  for (const r of ast.refs || []) {
    const opts = [];
    if (r.onDelete) opts.push(`delete: ${r.onDelete}`);
    if (r.onUpdate) opts.push(`update: ${r.onUpdate}`);
    const refName = r.name ? ` ${fmtIdent(r.name)}` : '';
    blocks.push(`Ref${refName}: ${fmtQual(r.from.schema, r.from.table)}.${fmtCols(r.from.columns)} ${r.relation} ${fmtQual(r.to.schema, r.to.table)}.${fmtCols(r.to.columns)}${opts.length ? ` [${opts.join(', ')}]` : ''}`);
  }
  for (const n of ast.notes || []) {
    blocks.push(`Note ${fmtIdent(n.name)} {\n  ${fmtNote(n.content)}\n}`);
  }
  return `${blocks.join('\n\n')}\n`;
}

/* ───────── AST 修改（供視覺化編輯器使用） ───────── */

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function mutateAst(astInput, action) {
  const ast = clone(astInput);
  const findTable = (key) => ast.tables.find((t) => tableKey(t.schema, t.name).toLowerCase() === String(key || '').toLowerCase());

  switch (action.type) {
    case 'addTable': {
      const name = String(action.name || 'new_table').trim();
      ast.tables.push({
        schema: String(action.schema || '').trim(),
        name,
        alias: String(action.alias || '').trim(),
        headerColor: String(action.headerColor || '').trim(),
        note: String(action.note || ''),
        columns: action.columns && action.columns.length ? action.columns : [
          { name: 'id', type: 'INTEGER', pk: true, notNull: true, unique: false, increment: true, note: '' },
        ],
        indexes: [],
      });
      break;
    }
    case 'updateTable': {
      const t = findTable(action.tableKey);
      if (!t) throw new Error(`找不到資料表 ${action.tableKey}`);
      const oldSchema = t.schema;
      const oldName = t.name;
      if (action.schema !== undefined) t.schema = String(action.schema).trim();
      if (action.name !== undefined) t.name = String(action.name).trim();
      if (action.alias !== undefined) t.alias = String(action.alias).trim();
      if (action.headerColor !== undefined) t.headerColor = String(action.headerColor).trim();
      if (action.note !== undefined) t.note = String(action.note);
      if (oldSchema !== t.schema || oldName !== t.name) {
        const oldFull = tableKey(oldSchema, oldName);
        const newFull = tableKey(t.schema, t.name);
        for (const r of ast.refs) {
          if (tableKey(r.from.schema, r.from.table) === oldFull) { r.from.schema = t.schema; r.from.table = t.name; }
          if (tableKey(r.to.schema, r.to.table) === oldFull) { r.to.schema = t.schema; r.to.table = t.name; }
        }
        for (const tg of ast.tableGroups) {
          tg.tables = tg.tables.map((x) => (x === oldFull ? newFull : x));
        }
      }
      break;
    }
    case 'deleteTable': {
      const t = findTable(action.tableKey);
      if (!t) break;
      const full = tableKey(t.schema, t.name).toLowerCase();
      ast.tables = ast.tables.filter((x) => tableKey(x.schema, x.name).toLowerCase() !== full);
      ast.refs = ast.refs.filter((r) => tableKey(r.from.schema, r.from.table).toLowerCase() !== full && tableKey(r.to.schema, r.to.table).toLowerCase() !== full);
      for (const tg of ast.tableGroups) tg.tables = tg.tables.filter((x) => x.toLowerCase() !== full);
      break;
    }
    case 'addColumn': {
      const t = findTable(action.tableKey);
      if (!t) throw new Error(`找不到資料表 ${action.tableKey}`);
      t.columns.push({
        name: String(action.column.name || 'new_col').trim(),
        type: String(action.column.type || 'VARCHAR(100)').trim(),
        pk: !!action.column.pk,
        notNull: !!action.column.notNull,
        unique: !!action.column.unique,
        increment: !!action.column.increment,
        default: action.column.default === '' ? undefined : action.column.default,
        defaultIsString: !!action.column.defaultIsString,
        defaultIsExpr: !!action.column.defaultIsExpr,
        note: String(action.column.note || ''),
      });
      break;
    }
    case 'updateColumn': {
      const t = findTable(action.tableKey);
      if (!t || !t.columns[action.index]) throw new Error('找不到欄位');
      const oldName = t.columns[action.index].name;
      const c = { ...t.columns[action.index], ...action.column };
      if (c.default === '') c.default = undefined;
      t.columns[action.index] = c;
      if (oldName !== c.name) {
        const full = tableKey(t.schema, t.name);
        for (const r of ast.refs) {
          if (tableKey(r.from.schema, r.from.table) === full) r.from.columns = r.from.columns.map((x) => (x === oldName ? c.name : x));
          if (tableKey(r.to.schema, r.to.table) === full) r.to.columns = r.to.columns.map((x) => (x === oldName ? c.name : x));
        }
      }
      break;
    }
    case 'deleteColumn': {
      const t = findTable(action.tableKey);
      if (!t) break;
      t.columns.splice(action.index, 1);
      break;
    }
    case 'moveColumn': {
      const t = findTable(action.tableKey);
      if (!t) break;
      const { from, to } = action;
      if (from < 0 || to < 0 || from >= t.columns.length || to >= t.columns.length) break;
      const [item] = t.columns.splice(from, 1);
      t.columns.splice(to, 0, item);
      break;
    }
    case 'addIndex': {
      const t = findTable(action.tableKey);
      if (!t) throw new Error(`找不到資料表 ${action.tableKey}`);
      t.indexes.push({ columns: action.columns || [], pk: !!action.pk, unique: !!action.unique, name: action.name || '', type: action.indexType || '', note: action.note || '' });
      break;
    }
    case 'deleteIndex': {
      const t = findTable(action.tableKey);
      if (t) t.indexes.splice(action.index, 1);
      break;
    }
    case 'addRef': {
      ast.refs.push({
        name: String(action.name || ''),
        relation: action.relation || '>',
        from: action.from,
        to: action.to,
        onDelete: action.onDelete || '',
        onUpdate: action.onUpdate || '',
      });
      break;
    }
    case 'deleteRef': {
      ast.refs.splice(action.index, 1);
      break;
    }
    case 'updateRef': {
      if (ast.refs[action.index]) ast.refs[action.index] = { ...ast.refs[action.index], ...action.ref };
      break;
    }
    default:
      throw new Error(`不支援的修改動作：${action.type}`);
  }
  return ast;
}

module.exports = { parseDbml, serializeDbml, mutateAst, tableKey, tokenize };
