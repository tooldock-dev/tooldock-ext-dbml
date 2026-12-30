// @ts-check
/**
 * 視覺化編輯對話框與 Inspector：新增／編輯／刪除資料表、欄位與外鍵關聯，並即時同步回 DBML。
 */

const modalDlg = () => /** @type {HTMLDialogElement} */ (document.getElementById('modalDlg'));

function openTableModal(tableKeyOrNull) {
  const dlg = modalDlg();
  const isNew = !tableKeyOrNull;
  const orig = isNew ? null : state.ast.tables.find((t) => `${t.schema ? `${t.schema}.` : ''}${t.name}` === tableKeyOrNull);
  const cols = orig ? JSON.parse(JSON.stringify(orig.columns)) : [
    { name: 'id', type: 'integer', pk: true, increment: true, notNull: true, unique: false, default: '', note: '' },
    { name: 'name', type: 'varchar(100)', pk: false, increment: false, notNull: true, unique: false, default: '', note: '' },
  ];

  const render = () => {
    dlg.className = 'wide';
    dlg.innerHTML = `<h2>${isNew ? '新增資料表' : `編輯資料表：${td.escape(tableKeyOrNull)}`}</h2>
      <div class="row" style="gap:10px;margin-bottom:10px">
        <div class="f" style="width:120px;margin:0"><label>Schema</label><input id="vtSchema" value="${td.escape(orig ? orig.schema : '')}" placeholder="選填"></div>
        <div class="f" style="flex:1;margin:0"><label>資料表名稱</label><input id="vtName" value="${td.escape(orig ? orig.name : 'new_table')}"></div>
        <div class="f" style="width:100px;margin:0"><label>Alias</label><input id="vtAlias" value="${td.escape(orig ? orig.alias : '')}"></div>
        <div class="f" style="width:90px;margin:0"><label>標題色</label><input id="vtColor" type="color" value="${orig && orig.headerColor ? orig.headerColor : '#1f4e79'}" style="height:30px;padding:1px"></div>
      </div>
      <div class="f"><label>說明（Note）</label><input id="vtNote" value="${td.escape(orig ? orig.note : '')}"></div>
      <div class="wtable"><table>
        <thead><tr><th>欄位名稱</th><th>型別</th><th>PK</th><th>自增</th><th>必填</th><th>唯一</th><th>預設值</th><th>說明</th><th></th></tr></thead>
        <tbody>${cols.map((c, i) => `<tr>
          <td><input data-i="${i}" data-f="name" value="${td.escape(c.name)}"></td>
          <td><input data-i="${i}" data-f="type" value="${td.escape(c.type)}" style="width:110px"></td>
          <td><input type="checkbox" data-i="${i}" data-f="pk" ${c.pk ? 'checked' : ''}></td>
          <td><input type="checkbox" data-i="${i}" data-f="increment" ${c.increment ? 'checked' : ''}></td>
          <td><input type="checkbox" data-i="${i}" data-f="notNull" ${c.notNull ? 'checked' : ''}></td>
          <td><input type="checkbox" data-i="${i}" data-f="unique" ${c.unique ? 'checked' : ''}></td>
          <td><input data-i="${i}" data-f="default" value="${td.escape(c.default ?? '')}" style="width:80px"></td>
          <td><input data-i="${i}" data-f="note" value="${td.escape(c.note || '')}"></td>
          <td style="white-space:nowrap">
            <button type="button" class="ghost" data-up="${i}" title="上移">↑</button>
            <button type="button" class="ghost" data-del="${i}" title="刪除">×</button>
          </td>
        </tr>`).join('')}</tbody>
      </table></div>
      <button type="button" class="secondary" id="vtAddCol">＋ 新增欄位</button>
      <div class="wfoot">
        ${isNew ? '' : '<button type="button" class="danger" id="vtDelete">刪除資料表</button>'}
        <span class="spacer"></span>
        <button type="button" class="secondary" id="vtCancel">取消</button>
        <button type="button" id="vtSave">套用到 DBML</button>
      </div>`;

    dlg.querySelectorAll('[data-f]').forEach((el) => {
      el.addEventListener('change', (ev) => {
        const t = /** @type {HTMLInputElement} */ (ev.target);
        cols[Number(t.dataset.i)][t.dataset.f] = t.type === 'checkbox' ? t.checked : t.value;
      });
    });
    dlg.querySelectorAll('[data-del]').forEach((el) => {
      el.addEventListener('click', () => { cols.splice(Number(/** @type {HTMLElement} */ (el).dataset.del), 1); render(); });
    });
    dlg.querySelectorAll('[data-up]').forEach((el) => {
      el.addEventListener('click', () => {
        const i = Number(/** @type {HTMLElement} */ (el).dataset.up);
        if (i > 0) { const tmp = cols[i - 1]; cols[i - 1] = cols[i]; cols[i] = tmp; render(); }
      });
    });
    dlg.querySelector('#vtAddCol').onclick = () => {
      cols.push({ name: `col_${cols.length + 1}`, type: 'varchar(100)', pk: false, increment: false, notNull: false, unique: false, default: '', note: '' });
      render();
    };
    dlg.querySelector('#vtCancel').onclick = () => dlg.close();
    if (!isNew) {
      dlg.querySelector('#vtDelete').onclick = async () => {
        await applyMutation({ type: 'deleteTable', tableKey: tableKeyOrNull });
        dlg.close();
      };
    }
    dlg.querySelector('#vtSave').onclick = async () => {
      const schema = /** @type {HTMLInputElement} */ (dlg.querySelector('#vtSchema')).value.trim();
      const name = /** @type {HTMLInputElement} */ (dlg.querySelector('#vtName')).value.trim();
      const alias = /** @type {HTMLInputElement} */ (dlg.querySelector('#vtAlias')).value.trim();
      const headerColor = /** @type {HTMLInputElement} */ (dlg.querySelector('#vtColor')).value;
      const note = /** @type {HTMLInputElement} */ (dlg.querySelector('#vtNote')).value;
      if (!name) { td.toast('請輸入資料表名稱', 'warn'); return; }
      const cleaned = cols.filter((c) => c.name.trim()).map((c) => ({ ...c, name: c.name.trim(), default: c.default === '' ? undefined : c.default }));
      if (isNew) {
        await applyMutation({ type: 'addTable', schema, name, alias, headerColor, note, columns: cleaned });
      } else {
        await applyMutation({ type: 'updateTable', tableKey: tableKeyOrNull, schema, name, alias, headerColor, note });
        const nextKey = schema ? `${schema}.${name}` : name;
        // 同步欄位列表（逐一更新或替換）
        const curText = editor.value;
        const parsed = await td.invoke('dbml.parse', curText);
        const t = parsed.ast.tables.find((x) => `${x.schema ? `${x.schema}.` : ''}${x.name}` === nextKey);
        if (t) {
          for (let i = t.columns.length - 1; i >= 0; i--) await applyMutation({ type: 'deleteColumn', tableKey: nextKey, index: i }, true);
          for (const c of cleaned) await applyMutation({ type: 'addColumn', tableKey: nextKey, column: c }, true);
        }
      }
      dlg.close();
      td.toast(isNew ? `已新增 ${name}` : `已更新 ${name}`, 'success');
    };
  };
  render();
  dlg.showModal();
}

function openRefModal() {
  const dlg = modalDlg();
  const tables = state.ast.tables || [];
  if (tables.length < 2) { td.toast('請先建立至少兩張資料表', 'warn'); return; }
  const tKeyOf = (t) => (t.schema ? `${t.schema}.${t.name}` : t.name);
  const colOpts = (t) => (t ? t.columns.map((c) => `<option value="${td.escape(c.name)}">${td.escape(c.name)}</option>`).join('') : '');

  dlg.className = '';
  dlg.innerHTML = `<h2>新增外鍵關聯（Ref）</h2>
    <div class="f"><label>關聯名稱（選填）</label><input id="rfName" placeholder="fk_orders_customer"></div>
    <div class="row" style="gap:10px">
      <div class="f" style="flex:1"><label>來源資料表</label><select id="rfFromTbl">${tables.map((t) => `<option value="${td.escape(tKeyOf(t))}">${td.escape(tKeyOf(t))}</option>`).join('')}</select></div>
      <div class="f" style="flex:1"><label>來源欄位</label><select id="rfFromCol"></select></div>
    </div>
    <div class="f"><label>關係基數</label><select id="rfRel"><option value=">">多對一 (N:1, >)</option><option value="-">一對一 (1:1, -)</option><option value="<">一對多 (1:N, <)</option><option value="<>">多對多 (M:N, <>)</option></select></div>
    <div class="row" style="gap:10px">
      <div class="f" style="flex:1"><label>目標資料表</label><select id="rfToTbl">${tables.map((t, i) => `<option value="${td.escape(tKeyOf(t))}" ${i === 1 ? 'selected' : ''}>${td.escape(tKeyOf(t))}</option>`).join('')}</select></div>
      <div class="f" style="flex:1"><label>目標欄位</label><select id="rfToCol"></select></div>
    </div>
    <div class="f"><label>ON DELETE 規則</label><select id="rfDel"><option value="">預設</option><option value="cascade">cascade</option><option value="set null">set null</option><option value="restrict">restrict</option></select></div>
    <div class="wfoot"><span class="spacer"></span><button type="button" class="secondary" id="rfCancel">取消</button><button type="button" id="rfAdd">新增關聯</button></div>`;

  const syncCols = () => {
    const fTbl = tables.find((t) => tKeyOf(t) === dlg.querySelector('#rfFromTbl').value);
    const tTbl = tables.find((t) => tKeyOf(t) === dlg.querySelector('#rfToTbl').value);
    dlg.querySelector('#rfFromCol').innerHTML = colOpts(fTbl);
    dlg.querySelector('#rfToCol').innerHTML = colOpts(tTbl);
  };
  syncCols();
  dlg.querySelector('#rfFromTbl').onchange = syncCols;
  dlg.querySelector('#rfToTbl').onchange = syncCols;
  dlg.querySelector('#rfCancel').onclick = () => dlg.close();
  dlg.querySelector('#rfAdd').onclick = async () => {
    const splitQual = (k) => { const parts = k.split('.'); return parts.length >= 2 ? { schema: parts[0], table: parts[1] } : { schema: '', table: parts[0] }; };
    const f = splitQual(dlg.querySelector('#rfFromTbl').value);
    const t = splitQual(dlg.querySelector('#rfToTbl').value);
    await applyMutation({
      type: 'addRef',
      name: dlg.querySelector('#rfName').value.trim(),
      relation: dlg.querySelector('#rfRel').value,
      from: { ...f, columns: [dlg.querySelector('#rfFromCol').value] },
      to: { ...t, columns: [dlg.querySelector('#rfToCol').value] },
      onDelete: dlg.querySelector('#rfDel').value,
    });
    dlg.close();
    td.toast('已新增外鍵關聯', 'success');
  };
  dlg.showModal();
}

function renderInspector(tableKey) {
  const box = document.getElementById('inspector');
  if (!tableKey) { box.hidden = true; return; }
  const t = state.ast.tables.find((x) => `${x.schema ? `${x.schema}.` : ''}${x.name}` === tableKey);
  if (!t) { box.hidden = true; return; }
  const rels = state.ast.refs.filter((r) => {
    const fk = r.from.schema ? `${r.from.schema}.${r.from.table}` : r.from.table;
    const tk = r.to.schema ? `${r.to.schema}.${r.to.table}` : r.to.table;
    return fk === tableKey || tk === tableKey;
  });
  box.hidden = false;
  box.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:6px">
      <b style="color:var(--fg-strong)">${td.escape(tableKey)}</b>
      <button class="ghost" id="insClose" style="min-height:20px;padding:0 5px">×</button>
    </div>
    ${t.note ? `<p class="muted" style="margin:0 0 8px">${td.escape(t.note)}</p>` : ''}
    <div class="hint" style="margin-bottom:4px">欄位（${t.columns.length}）</div>
    <div style="max-height:180px;overflow:auto;margin-bottom:8px">
      ${t.columns.map((c) => `<div style="display:flex;justify-content:space-between;padding:2px 0;border-bottom:1px solid var(--border)">
        <span>${c.pk ? '🔑 ' : ''}${td.escape(c.name)}</span>
        <span class="hint">${td.escape(c.type)}</span>
      </div>`).join('')}
    </div>
    ${rels.length ? `<div class="hint" style="margin-bottom:4px">關聯（${rels.length}）</div>${rels.map((r) => `<div class="hint" style="margin-bottom:2px">${td.escape(r.from.table)}.${td.escape(r.from.columns.join(','))} ${r.relation} ${td.escape(r.to.table)}.${td.escape(r.to.columns.join(','))}</div>`).join('')}` : ''}
    <div class="row" style="gap:6px;margin-top:10px">
      <button class="secondary" id="insJump" style="flex:1">跳到定義</button>
      <button id="insEdit" style="flex:1">視覺化編輯</button>
    </div>`;
  box.querySelector('#insClose').onclick = () => { box.hidden = true; };
  box.querySelector('#insJump').onclick = () => { if (t.loc) editor.goToLine(t.loc.line); };
  box.querySelector('#insEdit').onclick = () => openTableModal(tableKey);
}
