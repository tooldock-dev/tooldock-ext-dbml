'use strict';
/**
 * DBML Schema 查詢、欄位目錄、關聯分析、最短 JOIN 路徑查詢與 Lint 檢查。
 */
const { tableKey } = require('./dbml-parser');

function fkColumnSet(ast) {
  const set = new Set();
  for (const r of ast.refs || []) {
    const fkSide = r.relation === '<' ? r.to : r.from;
    const tk = tableKey(fkSide.schema, fkSide.table).toLowerCase();
    for (const c of fkSide.columns || []) set.add(`${tk}.${c.toLowerCase()}`);
  }
  return set;
}

function tableGroupMap(ast) {
  const map = new Map();
  for (const tg of ast.tableGroups || []) {
    for (const tk of tg.tables || []) map.set(tk.toLowerCase(), tg.name);
  }
  return map;
}

/** 解析查詢字串：支援 key:value 結構化條件與關鍵字全文搜尋 */
function parseQuery(raw) {
  const tokens = String(raw || '').match(/\S+/g) || [];
  const filters = [];
  const keywords = [];
  for (const tok of tokens) {
    const m = /^(table|col|column|type|pk|fk|nullable|unique|has|group|schema):(.+)$/i.exec(tok);
    if (m) filters.push({ key: m[1].toLowerCase(), val: m[2].toLowerCase() });
    else keywords.push(tok.toLowerCase());
  }
  return { filters, keywords };
}

function searchSchema(ast, rawQuery) {
  const { filters, keywords } = parseQuery(rawQuery);
  const fks = fkColumnSet(ast);
  const groups = tableGroupMap(ast);
  const matchedTables = [];
  const matchedColumns = [];

  for (const t of ast.tables || []) {
    const tk = tableKey(t.schema, t.name);
    const group = groups.get(tk.toLowerCase()) || '';
    const tBlob = `${tk} ${t.alias || ''} ${t.note || ''} ${group}`.toLowerCase();
    let tableMatchesFilters = true;
    for (const f of filters) {
      if (f.key === 'table' && !tk.toLowerCase().includes(f.val)) tableMatchesFilters = false;
      if (f.key === 'schema' && !(t.schema || '').toLowerCase().includes(f.val)) tableMatchesFilters = false;
      if (f.key === 'group' && !group.toLowerCase().includes(f.val)) tableMatchesFilters = false;
    }
    if (!tableMatchesFilters) continue;

    const hasColFilter = filters.some((f) => ['col', 'column', 'type', 'pk', 'fk', 'nullable', 'unique', 'has'].includes(f.key));
    if (!hasColFilter && keywords.every((k) => tBlob.includes(k))) {
      matchedTables.push({ table: tk, schema: t.schema, name: t.name, alias: t.alias, note: t.note, group, colCount: t.columns.length, loc: t.loc });
    }

    for (const c of t.columns || []) {
      const isFk = fks.has(`${tk.toLowerCase()}.${c.name.toLowerCase()}`);
      let ok = true;
      for (const f of filters) {
        if ((f.key === 'col' || f.key === 'column') && !c.name.toLowerCase().includes(f.val)) ok = false;
        if (f.key === 'type' && !c.type.toLowerCase().includes(f.val)) ok = false;
        if (f.key === 'pk' && String(!!c.pk) !== f.val) ok = false;
        if (f.key === 'fk' && String(isFk) !== f.val) ok = false;
        if (f.key === 'nullable' && String(!c.notNull && !c.pk) !== f.val) ok = false;
        if (f.key === 'unique' && String(!!c.unique) !== f.val) ok = false;
        if (f.key === 'has' && f.val === 'note' && !c.note) ok = false;
      }
      if (!ok) continue;
      const cBlob = `${tk} ${c.name} ${c.type} ${c.default || ''} ${c.note || ''} ${group}`.toLowerCase();
      if (keywords.every((k) => cBlob.includes(k))) {
        matchedColumns.push({ table: tk, schema: t.schema, column: c.name, type: c.type, pk: !!c.pk, fk: isFk, notNull: !!c.notNull, unique: !!c.unique, increment: !!c.increment, default: c.default ?? '', note: c.note || '', group, loc: c.loc });
      }
    }
  }

  const matchedEnums = (ast.enums || []).filter((en) => {
    if (filters.length) return false;
    const blob = `${en.name} ${en.values.map((v) => `${v.name} ${v.note}`).join(' ')}`.toLowerCase();
    return keywords.every((k) => blob.includes(k));
  });

  return { tables: matchedTables, columns: matchedColumns, enums: matchedEnums };
}

function columnCatalog(ast, filterText = '') {
  return searchSchema(ast, filterText).columns;
}

function tableRelations(ast, key) {
  const low = String(key || '').toLowerCase();
  const outgoing = [];
  const incoming = [];
  const neighbors = new Set();
  for (const r of ast.refs || []) {
    const fk = tableKey(r.from.schema, r.from.table);
    const tk = tableKey(r.to.schema, r.to.table);
    if (fk.toLowerCase() === low) {
      outgoing.push({ ref: r, target: tk });
      neighbors.add(tk);
    } else if (tk.toLowerCase() === low) {
      incoming.push({ ref: r, source: fk });
      neighbors.add(fk);
    }
  }
  return { outgoing, incoming, neighbors: [...neighbors] };
}

/** BFS 尋找兩張資料表之間的最短 JOIN 路徑，並產生 SELECT ... JOIN SQL */
function findJoinPath(ast, fromKey, toKey) {
  const target = String(toKey || '').toLowerCase();
  const start = String(fromKey || '').toLowerCase();
  if (!start || !target) return { found: false, hops: [], sql: '' };
  if (start === target) {
    const t = ast.tables.find((x) => tableKey(x.schema, x.name).toLowerCase() === start);
    const name = t ? tableKey(t.schema, t.name) : fromKey;
    return { found: true, hops: [], sql: `SELECT *\nFROM ${name};` };
  }

  /** @type {Map<string, { next: string, ref: any, reverse: boolean }[]>} */
  const adj = new Map();
  const addEdge = (a, b, ref, reverse) => {
    const ka = a.toLowerCase();
    if (!adj.has(ka)) adj.set(ka, []);
    adj.get(ka).push({ next: b, ref, reverse });
  };
  for (const r of ast.refs || []) {
    const a = tableKey(r.from.schema, r.from.table);
    const b = tableKey(r.to.schema, r.to.table);
    addEdge(a, b, r, false);
    addEdge(b, a, r, true);
  }

  const queue = [{ key: fromKey, path: [] }];
  const visited = new Set([start]);
  while (queue.length) {
    const cur = queue.shift();
    for (const edge of adj.get(cur.key.toLowerCase()) || []) {
      const nl = edge.next.toLowerCase();
      if (visited.has(nl)) continue;
      const nextPath = [...cur.path, { from: cur.key, to: edge.next, ref: edge.ref, reverse: edge.reverse }];
      if (nl === target) {
        const lines = [`SELECT *`, `FROM ${fromKey}`];
        for (const h of nextPath) {
          const leftTbl = tableKey(h.ref.from.schema, h.ref.from.table);
          const rightTbl = tableKey(h.ref.to.schema, h.ref.to.table);
          const onConds = h.ref.from.columns.map((c, i) => `${leftTbl}.${c} = ${rightTbl}.${h.ref.to.columns[i] || c}`).join(' AND ');
          lines.push(`JOIN ${h.to} ON ${onConds}`);
        }
        return { found: true, hops: nextPath, sql: `${lines.join('\n')};` };
      }
      visited.add(nl);
      queue.push({ key: edge.next, path: nextPath });
    }
  }
  return { found: false, hops: [], sql: '' };
}

function lintSchema(ast) {
  const issues = [];
  const tblMap = new Map();
  for (const t of ast.tables || []) {
    const tk = tableKey(t.schema, t.name);
    const low = tk.toLowerCase();
    if (tblMap.has(low)) issues.push({ level: 'error', code: 'DUP_TABLE', message: `重複的資料表名稱：${tk}`, loc: t.loc });
    tblMap.set(low, t);

    const colSet = new Set();
    let hasPk = (t.indexes || []).some((i) => i.pk);
    for (const c of t.columns || []) {
      if (c.pk) hasPk = true;
      const cl = c.name.toLowerCase();
      if (colSet.has(cl)) issues.push({ level: 'error', code: 'DUP_COL', message: `資料表 ${tk} 有重複欄位：${c.name}`, loc: c.loc });
      colSet.add(cl);
    }
    if (!hasPk) issues.push({ level: 'warn', code: 'NO_PK', message: `資料表 ${tk} 沒有主鍵（PK）`, loc: t.loc });
  }

  const connected = new Set();
  for (const r of ast.refs || []) {
    const fk = tableKey(r.from.schema, r.from.table);
    const tk = tableKey(r.to.schema, r.to.table);
    const ft = tblMap.get(fk.toLowerCase());
    const tt = tblMap.get(tk.toLowerCase());
    if (!ft) issues.push({ level: 'error', code: 'BROKEN_REF', message: `關聯找不到來源資料表：${fk}`, loc: r.loc });
    if (!tt) issues.push({ level: 'error', code: 'BROKEN_REF', message: `關聯找不到目標資料表：${tk}`, loc: r.loc });
    if (ft && tt) {
      connected.add(fk.toLowerCase());
      connected.add(tk.toLowerCase());
    }
    if (ft) {
      for (const c of r.from.columns || []) {
        if (!ft.columns.some((x) => x.name.toLowerCase() === c.toLowerCase())) {
          issues.push({ level: 'error', code: 'BROKEN_COL', message: `關聯找不到來源欄位：${fk}.${c}`, loc: r.loc });
        }
      }
    }
    if (tt) {
      for (const c of r.to.columns || []) {
        if (!tt.columns.some((x) => x.name.toLowerCase() === c.toLowerCase())) {
          issues.push({ level: 'error', code: 'BROKEN_COL', message: `關聯找不到目標欄位：${tk}.${c}`, loc: r.loc });
        }
      }
    }
  }

  if ((ast.tables || []).length > 1) {
    for (const t of ast.tables || []) {
      const tk = tableKey(t.schema, t.name);
      if (!connected.has(tk.toLowerCase())) {
        issues.push({ level: 'info', code: 'ISOLATED', message: `資料表 ${tk} 沒有任何外鍵關聯`, loc: t.loc });
      }
    }
  }
  return issues;
}

module.exports = { searchSchema, columnCatalog, tableRelations, findJoinPath, lintSchema };
