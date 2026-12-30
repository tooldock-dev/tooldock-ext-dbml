// @ts-check
/**
 * Schema 查詢與資料字典面板：
 * - 全文搜尋與結構化篩選（table: / col: / type: / pk:true / fk:true / has:note / group:）
 * - 欄位目錄表格（匯出 CSV 或分享為 tooldock.table）
 * - 最短 JOIN 路徑查詢與 SQL 產生
 * - 架構檢查（Lint）
 */

const qState = { tab: 'search', query: '', joinFrom: '', joinTo: '' };

async function renderQueryPane() {
  const host = document.getElementById('queryPane');
  const tables = (state.ast.tables || []).map((t) => (t.schema ? `${t.schema}.${t.name}` : t.name));

  host.innerHTML = `
    <div class="qtabs">
      <button class="${qState.tab === 'search' ? 'on' : 'secondary'}" data-qtab="search">結構搜尋與目錄</button>
      <button class="${qState.tab === 'join' ? 'on' : 'secondary'}" data-qtab="join">JOIN 路徑查詢</button>
      <button class="${qState.tab === 'lint' ? 'on' : 'secondary'}" data-qtab="lint">架構檢查 (${state.lint.length})</button>
    </div>
    <div id="qBody"></div>`;

  host.querySelectorAll('[data-qtab]').forEach((b) => {
    b.addEventListener('click', () => { qState.tab = /** @type {HTMLElement} */ (b).dataset.qtab || 'search'; renderQueryPane(); });
  });

  const body = host.querySelector('#qBody');

  if (qState.tab === 'search') {
    body.innerHTML = `
      <div class="row" style="gap:8px">
        <input id="qInput" value="${td.escape(qState.query)}" placeholder="搜尋表名、欄位、型別、註解，或 pk:true type:decimal has:note" style="flex:1">
        <button class="secondary" id="qCsv">匯出 CSV</button>
        <button id="qShare" ${state.canShare ? '' : 'hidden'}>⇄ 分享給報表產生器</button>
      </div>
      <div class="chips">
        ${['pk:true', 'fk:true', 'nullable:false', 'unique:true', 'has:note', 'type:decimal', 'type:varchar'].map((c) => `<button class="ghost qchip" data-chip="${c}">${c}</button>`).join('')}
        <button class="ghost" id="qClear">清除</button>
      </div>
      <div id="qResults"></div>`;

    const runSearch = async () => {
      qState.query = /** @type {HTMLInputElement} */ (body.querySelector('#qInput')).value;
      const r = await td.invoke('dbml.query', { text: editor.value, query: qState.query });
      const resEl = body.querySelector('#qResults');
      resEl.innerHTML = `<div class="hint" style="margin-bottom:8px">符合 ${r.tables.length} 張資料表、${r.columns.length} 個欄位（點擊列可跳轉至程式碼定義）</div>
        <div class="qgrid"><table class="grid">
          <thead><tr><th>資料表</th><th>欄位</th><th>型別</th><th>PK</th><th>FK</th><th>必填</th><th>預設值</th><th>說明</th></tr></thead>
          <tbody>${r.columns.map((c) => `<tr data-line="${c.loc ? c.loc.line : 1}" style="cursor:pointer">
            <td><b>${td.escape(c.table)}</b></td>
            <td>${td.escape(c.column)}</td>
            <td><code>${td.escape(c.type)}</code></td>
            <td>${c.pk ? '🔑' : ''}</td>
            <td>${c.fk ? '🔗' : ''}</td>
            <td>${c.notNull ? 'Y' : ''}</td>
            <td>${td.escape(c.default)}</td>
            <td>${td.escape(c.note)}</td>
          </tr>`).join('') || '<tr><td colspan="8" class="muted" style="text-align:center;padding:18px">沒有符合條件的欄位</td></tr>'}</tbody>
        </table></div>`;
      resEl.querySelectorAll('tr[data-line]').forEach((tr) => {
        tr.addEventListener('click', () => {
          const line = Number(tr.getAttribute('data-line'));
          setMode('split');
          editor.goToLine(line);
        });
      });
    };

    body.querySelector('#qInput').addEventListener('input', runSearch);
    body.querySelector('#qClear').onclick = () => { /** @type {HTMLInputElement} */ (body.querySelector('#qInput')).value = ''; runSearch(); };
    body.querySelectorAll('.qchip').forEach((b) => b.addEventListener('click', () => {
      const inp = /** @type {HTMLInputElement} */ (body.querySelector('#qInput'));
      const token = b.getAttribute('data-chip');
      inp.value = inp.value.trim() ? `${inp.value.trim()} ${token}` : token;
      runSearch();
    }));
    body.querySelector('#qCsv').onclick = async () => {
      const rows = await td.invoke('dbml.catalog', { text: editor.value, filter: qState.query });
      const esc = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const csv = `\uFEFF${['table,column,type,pk,fk,not_null,default,note', ...rows.map((r) => [r.table, r.column, r.type, r.pk, r.fk, r.notNull, r.default, r.note].map(esc).join(','))].join('\r\n')}\r\n`;
      const f = await td.invoke('dbml.saveFile', { text: csv, defaultName: 'catalog.csv', ext: 'csv', label: 'CSV' });
      if (f) td.toast(`已匯出 ${f}`, 'success');
    };
    body.querySelector('#qShare').onclick = async () => {
      const res = await td.invoke('dbml.shareCatalog', { text: editor.value, filter: qState.query, title: currentDoc().name });
      if (res && res.status === 'delivered') td.toast('已分享欄位目錄', 'success');
    };
    await runSearch();
    return;
  }

  if (qState.tab === 'join') {
    const fromVal = qState.joinFrom || tables[0] || '';
    const toVal = qState.joinTo || tables[tables.length - 1] || '';
    body.innerHTML = `<div class="row" style="gap:10px;margin-bottom:12px">
        <div class="f" style="flex:1;margin:0"><label>起始資料表</label><select id="jpFrom">${tables.map((t) => `<option ${t === fromVal ? 'selected' : ''}>${td.escape(t)}</option>`).join('')}</select></div>
        <div class="f" style="flex:1;margin:0"><label>目標資料表</label><select id="jpTo">${tables.map((t) => `<option ${t === toVal ? 'selected' : ''}>${td.escape(t)}</option>`).join('')}</select></div>
        <button id="jpRun" style="align-self:flex-end">尋找路徑</button>
      </div>
      <div id="jpOut"></div>`;
    const runJoin = async () => {
      qState.joinFrom = body.querySelector('#jpFrom').value;
      qState.joinTo = body.querySelector('#jpTo').value;
      const r = await td.invoke('dbml.joinPath', { text: editor.value, from: qState.joinFrom, to: qState.joinTo });
      const out = body.querySelector('#jpOut');
      if (!r.found) { out.innerHTML = '<div class="hint">找不到連接這兩張資料表的外鍵路徑。</div>'; return; }
      out.innerHTML = `<div class="hint" style="margin-bottom:8px">經過 ${r.hops.length} 層關聯：${r.hops.length ? [qState.joinFrom, ...r.hops.map((h) => h.to)].map(td.escape).join(' → ') : td.escape(qState.joinFrom)}</div>
        <textarea class="sqlPreview" id="jpSql" readonly>${td.escape(r.sql)}</textarea>
        <div class="row" style="justify-content:flex-end;margin-top:8px"><button id="jpCopy">複製 SQL</button></div>`;
      out.querySelector('#jpCopy').onclick = async () => { await copyText(r.sql); td.toast('已複製 JOIN SQL', 'success'); };
    };
    body.querySelector('#jpRun').onclick = runJoin;
    if (tables.length >= 2) await runJoin();
    return;
  }

  // lint
  const all = [...(state.ast.errors || []).map((e) => ({ level: 'error', message: `語法錯誤：${e.message}`, loc: e })), ...(state.lint || [])];
  body.innerHTML = all.length
    ? all.map((it) => `<div class="issue ${it.level}" data-line="${it.loc ? it.loc.line : 1}"><b>[${it.level.toUpperCase()}]</b> ${td.escape(it.message)}${it.loc ? ` <span class="hint">第 ${it.loc.line} 行</span>` : ''}</div>`).join('')
    : '<div class="empty">🎉 沒有發現任何語法錯誤或架構警告！</div>';
  body.querySelectorAll('.issue[data-line]').forEach((el) => {
    el.addEventListener('click', () => { setMode('split'); editor.goToLine(Number(el.getAttribute('data-line'))); });
  });
}
