// @ts-check
/** DBML 編輯與查詢工具：主畫面邏輯 */
const td = window.tooldock;
const $ = (sel) => /** @type {any} */ (document.querySelector(sel));

const state = {
  docs: [],
  activeId: null,
  ast: { project: null, tables: [], refs: [], enums: [], tableGroups: [], errors: [] },
  lint: [],
  mode: 'split',
  defaultDialect: 'oracle',
  canShare: false,
  canPdf: false,
  positions: {},
  parseTimer: 0,
};

const currentDoc = () => state.docs.find((d) => d.id === state.activeId) || state.docs[0] || { id: '', name: 'schema.dbml', filePath: '', content: '', positions: {} };

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback */ }
  const t = document.createElement('textarea');
  t.value = text; t.style.cssText = 'position:fixed;opacity:0';
  (document.querySelector('dialog[open]') || document.body).appendChild(t);
  t.select(); const ok = document.execCommand('copy'); t.remove(); return ok;
}

const editor = /** @type {any} */ (window).DbmlEditor.create($('#cmHost'), {
  placeholder: 'Table users {\n  id integer [pk, increment]\n  name varchar(100) [not null]\n}',
  keys: { 'Mod-s': () => saveCurrentDoc() },
});

const diagram = new ErDiagram($('#diagramSvg'), {
  onSelectTable: (key) => {
    renderInspector(key);
    if (key) {
      const t = state.ast.tables.find((x) => `${x.schema ? `${x.schema}.` : ''}${x.name}` === key);
      if (t && t.loc && state.mode === 'split') editor.goToLine(t.loc.line);
    }
  },
  onEditTable: (key) => openTableModal(key),
  onSelectRef: (ri) => {
    const r = state.ast.refs[ri];
    if (r && r.loc) editor.goToLine(r.loc.line);
  },
  onPositionsChange: (pos) => {
    state.positions = { ...pos };
    const doc = currentDoc();
    if (doc) doc.positions = state.positions;
  },
});

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#editorPane').hidden = mode === 'diagram' || mode === 'query';
  $('#editorPane').style.width = mode === 'edit' ? '100%' : '42%';
  $('#vSplitter').hidden = mode !== 'split';
  $('#diagramPane').hidden = mode === 'edit' || mode === 'query';
  $('#queryPane').hidden = mode !== 'query';
  if (mode === 'query') renderQueryPane();
  if (mode === 'diagram' || mode === 'split') diagram.render();
}

async function parseAndRender(fit = false) {
  try {
    const r = await td.invoke('dbml.parse', editor.value);
    state.ast = r.ast;
    state.lint = r.lint;
    diagram.setData(state.ast, state.positions);
    if (fit) diagram.fit();
    renderSideSchema();
    renderSideIssues();
    if (state.mode === 'query') renderQueryPane();
    const errs = (state.ast.errors || []).length;
    $('#footLeft').textContent = `${state.ast.tables.length} 張資料表　${state.ast.refs.length} 條關聯　${(state.ast.enums || []).length} 個列舉`;
    $('#footRight').textContent = errs ? `${errs} 個語法錯誤` : state.lint.length ? `${state.lint.length} 個檢查提示` : '語法正確';
  } catch (err) {
    $('#footRight').textContent = err instanceof Error ? err.message : String(err);
  }
}

async function applyMutation(action, silent = false) {
  const r = await td.invoke('dbml.mutate', { text: editor.value, action });
  editor.replaceAll(r.text);
  state.ast = r.ast;
  state.lint = r.lint;
  if (!silent) {
    diagram.setData(state.ast, state.positions);
    renderSideSchema();
    renderSideIssues();
    if (state.mode === 'query') renderQueryPane();
  }
}

function renderSideSchema() {
  const kw = ($('#sideFilter').value || '').trim().toLowerCase();
  const tables = (state.ast.tables || []).filter((t) => !kw || t.name.toLowerCase().includes(kw) || (t.schema || '').toLowerCase().includes(kw));
  const enums = (state.ast.enums || []).filter((e) => !kw || e.name.toLowerCase().includes(kw));
  const html = [];
  if (tables.length) {
    html.push(`<div class="secTitle">資料表（${tables.length}）</div>`);
    for (const t of tables) {
      const k = t.schema ? `${t.schema}.${t.name}` : t.name;
      html.push(`<div class="item" data-tk="${td.escape(k)}"><span>📋</span><span class="n">${td.escape(k)}</span><span class="c">${t.columns.length}</span></div>`);
    }
  }
  if (enums.length) {
    html.push(`<div class="secTitle">列舉（${enums.length}）</div>`);
    for (const en of enums) {
      html.push(`<div class="item" data-line="${en.loc ? en.loc.line : 1}"><span>🏷</span><span class="n">${td.escape(en.name)}</span><span class="c">${en.values.length}</span></div>`);
    }
  }
  $('#schemaTree').innerHTML = html.length ? html.join('') : '<div class="sideEmpty">沒有資料表</div>';
}

function renderDocs() {
  $('#docList').innerHTML = state.docs.map((d) => `<div class="item ${d.id === state.activeId ? 'sel' : ''}" data-doc="${td.escape(d.id)}">
    <span>📐</span><span class="n" title="${td.escape(d.filePath || d.name)}">${td.escape(d.name)}</span>
    <button class="ghost del" data-del="${td.escape(d.id)}">×</button>
  </div>`).join('');
}

function renderSideIssues() {
  const all = [...(state.ast.errors || []).map((e) => ({ level: 'error', message: e.message, loc: e })), ...(state.lint || [])];
  const badge = $('#issueCount');
  badge.hidden = !all.length;
  badge.textContent = String(all.length);
  badge.classList.toggle('err', all.some((x) => x.level === 'error'));
  $('#issueList').innerHTML = all.length
    ? all.map((it) => `<div class="issue ${it.level}" data-line="${it.loc ? it.loc.line : 1}">${td.escape(it.message)}${it.loc ? ` <span class="hint">:${it.loc.line}</span>` : ''}</div>`).join('')
    : '<div class="sideEmpty">沒有問題</div>';
}

async function openDoc(doc, fit = true) {
  state.activeId = doc.id;
  state.positions = doc.positions ? { ...doc.positions } : {};
  $('#docTitle').textContent = doc.name;
  editor.value = doc.content || '';
  renderDocs();
  await parseAndRender(fit);
}

async function saveCurrentDoc() {
  const doc = currentDoc();
  const r = await td.invoke('doc.save', { id: doc.id, name: doc.name, filePath: doc.filePath, content: editor.value, positions: state.positions });
  state.docs = r.docs;
  state.activeId = r.doc.id;
  renderDocs();
  td.toast(`已儲存「${r.doc.name}」`, 'success');
}

async function openDdlExportModal() {
  const dlg = $('#modalDlg');
  dlg.className = 'wide';
  dlg.innerHTML = `<h2>匯出 SQL DDL</h2>
    <div class="row" style="gap:10px;margin-bottom:10px">
      <label>目標資料庫方言：</label>
      <select id="expDial">${['oracle', 'sqlite', 'h2', 'postgresql', 'mysql'].map((d) => `<option value="${d}" ${d === state.defaultDialect ? 'selected' : ''}>${d.toUpperCase()}</option>`).join('')}</select>
    </div>
    <textarea class="sqlPreview" id="expOut" style="height:340px" readonly></textarea>
    <div class="wfoot">
      <span class="spacer"></span>
      <button class="secondary" id="expClose">關閉</button>
      <button class="secondary" id="expShare" ${state.canShare ? '' : 'hidden'}>分享 SQL</button>
      <button class="secondary" id="expSave">存成 .sql</button>
      <button id="expCopy">複製</button>
    </div>`;
  const gen = async () => {
    const r = await td.invoke('dbml.exportDdl', { text: editor.value, dialect: dlg.querySelector('#expDial').value });
    dlg.querySelector('#expOut').value = r.ddl;
  };
  await gen();
  dlg.querySelector('#expDial').onchange = gen;
  dlg.querySelector('#expClose').onclick = () => dlg.close();
  dlg.querySelector('#expCopy').onclick = async () => { await copyText(dlg.querySelector('#expOut').value); td.toast('已複製 DDL', 'success'); };
  dlg.querySelector('#expSave').onclick = async () => {
    const dial = dlg.querySelector('#expDial').value;
    const f = await td.invoke('dbml.saveFile', { text: dlg.querySelector('#expOut').value, defaultName: `${currentDoc().name.replace(/\.dbml$/i, '')}-${dial}.sql`, ext: 'sql', label: 'SQL' });
    if (f) td.toast(`已儲存 ${f}`, 'success');
  };
  dlg.querySelector('#expShare').onclick = async () => {
    await td.invoke('dbml.shareDdl', { ddl: dlg.querySelector('#expOut').value, dialect: dlg.querySelector('#expDial').value, title: currentDoc().name });
    td.toast('已分享 SQL', 'success');
  };
  dlg.showModal();
}

async function openImportDdlModal() {
  const dlg = $('#modalDlg');
  dlg.className = 'wide';
  dlg.innerHTML = `<h2>從 SQL DDL 匯入產生 DBML</h2>
    <div class="row" style="gap:8px;margin-bottom:8px">
      <button class="secondary" id="impPick">開啟 .sql 檔…</button>
      <span class="hint">支援 CREATE TABLE / ALTER TABLE ... FOREIGN KEY / CREATE INDEX / COMMENT ON</span>
    </div>
    <textarea class="sqlPreview" id="impSql" style="height:260px" placeholder="貼上 CREATE TABLE ... SQL"></textarea>
    <div class="wfoot"><span class="spacer"></span><button class="secondary" id="impCancel">取消</button><button id="impRun">轉換為 DBML</button></div>`;
  dlg.querySelector('#impPick').onclick = async () => {
    const r = await td.invoke('dbml.pickSqlFile');
    if (r) dlg.querySelector('#impSql').value = r.sql;
  };
  dlg.querySelector('#impCancel').onclick = () => dlg.close();
  dlg.querySelector('#impRun').onclick = async () => {
    const sql = dlg.querySelector('#impSql').value;
    if (!sql.trim()) return;
    const r = await td.invoke('dbml.importDdl', { sql, title: currentDoc().name.replace(/\.dbml$/i, '') });
    editor.replaceAll(r.dbml);
    await parseAndRender(true);
    dlg.close();
    td.toast(`已匯入 ${r.ast.tables.length} 張資料表`, 'success');
  };
  dlg.showModal();
}

async function exportPng() {
  const svgStr = diagram.exportSvgString();
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = img.width * 2;
    canvas.height = img.height * 2;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${currentDoc().name.replace(/\.dbml$/i, '')}.png`;
    a.click();
    td.toast('已下載 PNG 圖片', 'success');
  };
  img.src = url;
}

/* ───────── 事件綁定 ───────── */
editor.addEventListener('input', () => {
  clearTimeout(state.parseTimer);
  state.parseTimer = setTimeout(() => parseAndRender(false), 180);
});

$('#toggleSide').onclick = () => document.body.classList.toggle('side-hidden');
$('#sideTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-pane]'); if (!b) return;
  document.querySelectorAll('#sideTabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.sidePane').forEach((x) => { x.hidden = x.id !== `pane-${b.dataset.pane}`; });
});
$('#modeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mode]'); if (b) setMode(b.dataset.mode);
});
$('#sideFilter').oninput = () => renderSideSchema();
$('#schemaTree').addEventListener('click', (e) => {
  const item = e.target.closest('.item'); if (!item) return;
  if (item.dataset.tk) {
    diagram.focusTable(item.dataset.tk);
    renderInspector(item.dataset.tk);
    const t = state.ast.tables.find((x) => `${x.schema ? `${x.schema}.` : ''}${x.name}` === item.dataset.tk);
    if (t && t.loc) editor.goToLine(t.loc.line);
  } else if (item.dataset.line) {
    editor.goToLine(Number(item.dataset.line));
  }
});
$('#issueList').addEventListener('click', (e) => {
  const el = e.target.closest('.issue[data-line]'); if (el) editor.goToLine(Number(el.dataset.line));
});
$('#docList').addEventListener('click', async (e) => {
  if (e.target.dataset.del) {
    e.stopPropagation();
    const r = await td.invoke('doc.remove', e.target.dataset.del);
    state.docs = r.docs;
    await openDoc(state.docs[0], true);
    return;
  }
  const row = e.target.closest('.item[data-doc]');
  if (row) {
    const doc = state.docs.find((d) => d.id === row.dataset.doc);
    if (doc) await openDoc(doc, true);
  }
});
$('#newDocBtn').onclick = async () => {
  const r = await td.invoke('doc.save', { name: `schema-${state.docs.length + 1}.dbml`, content: 'Table example {\n  id integer [pk, increment]\n  name varchar(100) [not null]\n}\n', positions: {} });
  state.docs = r.docs;
  await openDoc(r.doc, true);
};
$('#openDbmlBtn').onclick = async () => {
  const r = await td.invoke('doc.openFile');
  if (r) { state.docs = r.docs; await openDoc(r.doc, true); }
};
$('#addTableBtn').onclick = () => openTableModal(null);
$('#addRefBtn').onclick = () => openRefModal();
$('#formatBtn').onclick = async () => {
  try {
    const r = await td.invoke('dbml.format', editor.value);
    editor.replaceAll(r.text);
    await parseAndRender(false);
    td.toast('已完成 DBML 排版', 'success');
  } catch (err) { td.toast(err instanceof Error ? err.message : String(err), 'error'); }
};
$('#importDdlBtn').onclick = () => openImportDdlModal();
$('#saveBtn').onclick = () => saveCurrentDoc();
$('#exportBtn').onclick = (e) => { e.stopPropagation(); $('#exportMenu').hidden = !$('#exportMenu').hidden; };
document.addEventListener('click', () => { $('#exportMenu').hidden = true; });
$('#exportMenu').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-exp]'); if (!b) return;
  $('#exportMenu').hidden = true;
  const k = b.dataset.exp;
  if (k === 'ddl') openDdlExportModal();
  else if (k === 'svg') {
    const f = await td.invoke('dbml.saveFile', { text: diagram.exportSvgString(), defaultName: `${currentDoc().name.replace(/\.dbml$/i, '')}.svg`, ext: 'svg', label: 'SVG' });
    if (f) td.toast(`已匯出 ${f}`, 'success');
  } else if (k === 'png') exportPng();
  else if (k === 'pdf') {
    const r = await td.invoke('dbml.exportPdf', { text: editor.value, svg: diagram.exportSvgString(), title: currentDoc().name.replace(/\.dbml$/i, '') });
    if (r) td.toast(`已匯出 ${r.filePath}`, 'success');
  } else if (k === 'dbml') {
    const r = await td.invoke('doc.saveAs', { id: currentDoc().id, name: currentDoc().name, content: editor.value });
    if (r) { state.docs = r.docs; state.activeId = r.doc.id; $('#docTitle').textContent = r.doc.name; renderDocs(); td.toast(`已儲存 ${r.doc.filePath}`, 'success'); }
  }
});

$('#zIn').onclick = () => diagram.zoom(1.18);
$('#zOut').onclick = () => diagram.zoom(0.84);
$('#zFit').onclick = () => diagram.fit();
$('#zLayout').onclick = () => diagram.autoLayout(true);

const vSplit = $('#vSplitter');
vSplit.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const pane = $('#editorPane');
  const startX = e.clientX;
  const startW = pane.getBoundingClientRect().width;
  const move = (ev) => { pane.style.width = `${Math.max(240, startW + ev.clientX - startX)}px`; };
  const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});

td.on('doc.imported', async ({ docs, doc }) => {
  state.docs = docs;
  await openDoc(doc, true);
  td.toast(`已從其他工具匯入「${doc.name}」`, 'success');
});
td.on('command', async (cmd) => {
  if (cmd === 'openFile') $('#openDbmlBtn').click();
  if (cmd === 'importSql') openImportDdlModal();
});

(async () => {
  const init = await td.invoke('init');
  Object.assign(state, { docs: init.docs, defaultDialect: init.defaultDialect, canShare: init.canShare, canPdf: init.canPdf });
  document.documentElement.style.setProperty('--editor-font-size', `${init.fontSize || 13}px`);
  setMode(init.defaultMode || 'split');
  await openDoc(state.docs[0], true);
})();
