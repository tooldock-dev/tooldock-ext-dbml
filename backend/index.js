// @ts-check
'use strict';
/**
 * DBML 編輯與查詢工具：後端
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseDbml, serializeDbml, mutateAst } = require('./dbml-parser');
const { searchSchema, columnCatalog, tableRelations, findJoinPath, lintSchema } = require('./dbml-query');
const { dbmlToDdl, ddlToDbml } = require('./ddl-convert');
const { SAMPLE_DBML } = require('./sample');

/** @param {import('tooldock-types').ExtensionContext} ctx */
exports.activate = (ctx) => {
  const docs = () => ctx.storage.get('docs', []);
  const saveDocs = (list) => ctx.storage.set('docs', list);
  const ensureInitialDocs = () => {
    let list = docs();
    if (!list.length) {
      list = [{ id: crypto.randomUUID(), name: '示範結構.dbml', filePath: '', content: SAMPLE_DBML, positions: {}, updatedAt: Date.now() }];
      saveDocs(list);
    }
    return list;
  };

  ctx.ui.handle('init', () => ({
    docs: ensureInitialDocs(),
    defaultMode: ctx.settings.get('dbmlEditor.defaultMode', 'split'),
    fontSize: Number(ctx.settings.get('dbmlEditor.fontSize', 13)),
    defaultDialect: ctx.settings.get('dbmlEditor.defaultDialect', 'oracle'),
    canShare: !!ctx.exchange,
    canPdf: !!ctx.render,
  }));

  ctx.ui.handle('doc.save', ({ id, name, content, filePath, positions }) => {
    const list = docs();
    const docId = id || crypto.randomUUID();
    const next = {
      id: docId,
      name: String(name || 'untitled.dbml').trim(),
      filePath: String(filePath || ''),
      content: String(content || ''),
      positions: positions || {},
      updatedAt: Date.now(),
    };
    const idx = list.findIndex((d) => d.id === docId);
    if (idx >= 0) list[idx] = { ...list[idx], ...next };
    else list.unshift(next);
    saveDocs(list);
    if (next.filePath) {
      fs.writeFileSync(next.filePath, next.content, 'utf8');
    }
    return { docs: list, doc: next };
  });

  ctx.ui.handle('doc.remove', (id) => {
    const list = docs().filter((d) => d.id !== id);
    saveDocs(list);
    return { docs: ensureInitialDocs() };
  });

  ctx.ui.handle('doc.openFile', async () => {
    const r = await ctx.window.showOpenDialog({
      title: '開啟 .dbml 檔案',
      properties: ['openFile'],
      filters: [{ name: 'DBML 檔案', extensions: ['dbml', 'txt'] }],
    });
    if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return null;
    const fp = r.filePaths[0];
    const content = fs.readFileSync(fp, 'utf8');
    const name = path.basename(fp);
    const list = docs();
    const existing = list.find((d) => d.filePath === fp);
    const doc = existing
      ? { ...existing, name, content, updatedAt: Date.now() }
      : { id: crypto.randomUUID(), name, filePath: fp, content, positions: {}, updatedAt: Date.now() };
    if (existing) list[list.indexOf(existing)] = doc;
    else list.unshift(doc);
    saveDocs(list);
    return { docs: list, doc };
  });

  ctx.ui.handle('doc.saveAs', async ({ id, content, name }) => {
    const save = await ctx.window.showSaveDialog({
      title: '另存為 .dbml',
      defaultPath: String(name || 'schema.dbml').endsWith('.dbml') ? name : `${name || 'schema'}.dbml`,
      filters: [{ name: 'DBML 檔案', extensions: ['dbml'] }],
    });
    if (!save || save.canceled || !save.filePath) return null;
    fs.writeFileSync(save.filePath, String(content || ''), 'utf8');
    const list = docs();
    const idx = list.findIndex((d) => d.id === id);
    const next = {
      ...(idx >= 0 ? list[idx] : { id: id || crypto.randomUUID(), positions: {} }),
      name: path.basename(save.filePath),
      filePath: save.filePath,
      content: String(content || ''),
      updatedAt: Date.now(),
    };
    if (idx >= 0) list[idx] = next; else list.unshift(next);
    saveDocs(list);
    return { docs: list, doc: next };
  });

  /* ───────── 解析、排版、修改、查詢 ───────── */

  ctx.ui.handle('dbml.parse', (text) => {
    const ast = parseDbml(text);
    const lint = lintSchema(ast);
    return { ast, lint };
  });

  ctx.ui.handle('dbml.format', (text) => {
    const ast = parseDbml(text);
    if (ast.errors.length) throw new Error(`語法有 ${ast.errors.length} 個錯誤（第 ${ast.errors[0].line} 行：${ast.errors[0].message}），請修正後再排版`);
    return { text: serializeDbml(ast) };
  });

  ctx.ui.handle('dbml.mutate', ({ text, action }) => {
    const ast = parseDbml(text);
    const nextAst = mutateAst(ast, action);
    return { ast: nextAst, text: serializeDbml(nextAst), lint: lintSchema(nextAst) };
  });

  ctx.ui.handle('dbml.query', ({ text, query }) => searchSchema(parseDbml(text), query));
  ctx.ui.handle('dbml.catalog', ({ text, filter }) => columnCatalog(parseDbml(text), filter));
  ctx.ui.handle('dbml.relations', ({ text, tableKey }) => tableRelations(parseDbml(text), tableKey));
  ctx.ui.handle('dbml.joinPath', ({ text, from, to }) => findJoinPath(parseDbml(text), from, to));
  ctx.ui.handle('dbml.lint', (text) => lintSchema(parseDbml(text)));

  /* ───────── SQL DDL 雙向轉換與匯出 ───────── */

  ctx.ui.handle('dbml.exportDdl', ({ text, dialect }) => {
    const ast = parseDbml(text);
    return { ddl: dbmlToDdl(ast, dialect || ctx.settings.get('dbmlEditor.defaultDialect', 'oracle')) };
  });

  ctx.ui.handle('dbml.importDdl', ({ sql, title, dialect }) => ddlToDbml(sql, { title, dialect }));

  ctx.ui.handle('dbml.pickSqlFile', async () => {
    const r = await ctx.window.showOpenDialog({
      title: '開啟 SQL DDL 檔案',
      properties: ['openFile'],
      filters: [{ name: 'SQL 檔案', extensions: ['sql', 'txt'] }],
    });
    if (!r || r.canceled || !r.filePaths || !r.filePaths[0]) return null;
    return { name: path.basename(r.filePaths[0], path.extname(r.filePaths[0])), sql: fs.readFileSync(r.filePaths[0], 'utf8') };
  });

  ctx.ui.handle('dbml.saveFile', async ({ text, defaultName, ext, label }) => {
    const save = await ctx.window.showSaveDialog({
      title: `匯出 .${ext}`,
      defaultPath: defaultName,
      filters: [{ name: label || ext.toUpperCase(), extensions: [ext] }],
    });
    if (!save || save.canceled || !save.filePath) return null;
    fs.writeFileSync(save.filePath, String(text || ''), 'utf8');
    return save.filePath;
  });

  ctx.ui.handle('dbml.exportPdf', async ({ text, svg, title }) => {
    const ast = parseDbml(text);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    const htmlTables = ast.tables.map((t) => `
      <h2>${esc(t.schema ? `${t.schema}.${t.name}` : t.name)}</h2>
      ${t.note ? `<p>${esc(t.note)}</p>` : ''}
      <table><thead><tr><th>欄位</th><th>型別</th><th>PK</th><th>必填</th><th>預設值</th><th>說明</th></tr></thead>
      <tbody>${t.columns.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.type)}</td><td>${c.pk ? 'PK' : ''}</td><td>${c.notNull ? 'Y' : ''}</td><td>${esc(c.default ?? '')}</td><td>${esc(c.note || '')}</td></tr>`).join('')}</tbody></table>
    `).join('\n');
    const html = `<h1>${esc(title || (ast.project && ast.project.name) || '資料庫結構資料字典')}</h1>
      ${svg ? `<div style="margin:12px 0;text-align:center">${svg}</div>` : ''}
      ${htmlTables}`;

    const ext = ctx.render ? 'pdf' : 'html';
    const save = await ctx.window.showSaveDialog({
      title: ext === 'pdf' ? '匯出 PDF 資料字典' : '匯出 HTML 資料字典',
      defaultPath: `${String(title || 'schema').replace(/[^\w.-]+/g, '_')}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!save || save.canceled || !save.filePath) return null;

    if (ctx.render) {
      const r = await ctx.render.pdf({
        html,
        output: save.filePath,
        stylesheet: 'document',
        page: { size: 'A4', landscape: true, margin: 12 },
        footer: '｜第 {page} 頁 / 共 {pages} 頁｜',
      });
      return { status: r.status, filePath: save.filePath };
    }
    fs.writeFileSync(save.filePath, `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${html}</body></html>`, 'utf8');
    return { status: 'done', filePath: save.filePath };
  });

  ctx.ui.handle('dbml.shareCatalog', async ({ text, filter, title }) => {
    if (!ctx.exchange) throw new Error('需要 ToolDock 1.4.0 以上');
    const rows = columnCatalog(parseDbml(text), filter);
    const pkg = ctx.exchange.create('tooldock.table', {
      columns: [
        { name: 'table', title: '資料表', type: 'string' },
        { name: 'column', title: '欄位', type: 'string' },
        { name: 'type', title: '型別', type: 'string' },
        { name: 'pk', title: '主鍵', type: 'bool' },
        { name: 'fk', title: '外鍵', type: 'bool' },
        { name: 'not_null', title: '必填', type: 'bool' },
        { name: 'default', title: '預設值', type: 'string' },
        { name: 'note', title: '說明', type: 'string' },
      ],
      rows: rows.map((r) => [r.table, r.column, r.type, r.pk, r.fk, r.notNull, r.default, r.note]),
    }, { title: `欄位目錄：${title || 'DBML'}`.slice(0, 200) });
    return ctx.exchange.share(pkg);
  });

  ctx.ui.handle('dbml.shareDdl', async ({ ddl, dialect, title }) => {
    if (!ctx.exchange) throw new Error('需要 ToolDock 1.4.0 以上');
    const pkg = ctx.exchange.create('tooldock.text', {
      mime: 'text/sql',
      text: String(ddl || ''),
      filename: `${String(title || 'schema').replace(/[^\w.-]+/g, '_')}-${dialect}.sql`,
    }, { title: `SQL DDL (${dialect})：${title || 'DBML'}`.slice(0, 200) });
    return ctx.exchange.share(pkg);
  });

  ctx.commands.register('dbmlEditor.open', () => ctx.window.openView('dbmlEditor.main'));
  ctx.commands.register('dbmlEditor.openFile', async () => {
    await ctx.window.openView('dbmlEditor.main');
    ctx.ui.emit('command', 'openFile');
  });
  ctx.commands.register('dbmlEditor.importSql', async () => {
    await ctx.window.openView('dbmlEditor.main');
    ctx.ui.emit('command', 'importSql');
  });
};

exports.importText = async (ctx, pkg) => {
  const payload = pkg && pkg.payload;
  const text = payload && payload.text ? String(payload.text) : '';
  const name = (payload && payload.filename) || `${(pkg && pkg.title) || 'imported'}.dbml`;
  const list = ctx.storage.get('docs', []);
  const doc = { id: crypto.randomUUID(), name, filePath: '', content: text, positions: {}, updatedAt: Date.now() };
  list.unshift(doc);
  ctx.storage.set('docs', list);
  ctx.ui.emit('doc.imported', { docs: list, doc });
  return { status: 'imported', message: `已在 DBML 工具開啟「${name}」` };
};
