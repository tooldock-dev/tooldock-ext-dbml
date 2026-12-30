// @ts-check
/**
 * 互動式 SVG ER 關聯圖引擎：
 * - 依 TableGroup 與外鍵拓樸自動排版
 * - 拖曳資料表卡片並保存座標
 * - 滾輪縮放、畫布拖曳平移、適合畫面
 * - Crow's foot 貝茲曲線關聯線與鄰居高亮
 * - 獨立 SVG 匯出 / PNG 匯出
 */

const CARD_W = 240;
const HEAD_H = 34;
const ROW_H = 24;
const PAD_B = 8;

const tKey = (/** @type {any} */ s, /** @type {any} */ n) => (s ? `${s}.${n}` : String(n || ''));
const cardHeight = (/** @type {any} */ t) => HEAD_H + Math.max(1, (t.columns || []).length) * ROW_H + PAD_B;

class ErDiagram {
  /**
   * @param {SVGSVGElement} svg
   * @param {{ onSelectTable?: Function, onEditTable?: Function, onSelectRef?: Function, onPositionsChange?: Function }} callbacks
   */
  constructor(svg, callbacks = {}) {
    this.svg = svg;
    this.cb = callbacks;
    this.ast = { tables: [], refs: [], tableGroups: [] };
    this.positions = {};
    this.view = { x: 40, y: 40, scale: 1 };
    this.selectedTable = null;
    this.drag = null;
    this._bindEvents();
  }

  setData(ast, positions = {}) {
    this.ast = ast || { tables: [], refs: [], tableGroups: [] };
    this.positions = { ...positions };
    const missing = this.ast.tables.filter((t) => !this.positions[tKey(t.schema, t.name)]);
    if (missing.length) {
      if (Object.keys(this.positions).length === 0) this.autoLayout(false);
      else this._placeMissing(missing);
    }
    this.render();
  }

  _placeMissing(missing) {
    let maxX = 40;
    for (const p of Object.values(this.positions)) maxX = Math.max(maxX, p.x + CARD_W + 70);
    let y = 40;
    for (const t of missing) {
      this.positions[tKey(t.schema, t.name)] = { x: maxX, y };
      y += cardHeight(t) + 40;
    }
  }

  autoLayout(notify = true) {
    const tables = this.ast.tables || [];
    const byKey = new Map(tables.map((t) => [tKey(t.schema, t.name).toLowerCase(), t]));
    const depth = new Map();
    const visit = (tk, stack = new Set()) => {
      if (depth.has(tk)) return depth.get(tk);
      if (stack.has(tk)) return 0;
      stack.add(tk);
      let d = 0;
      for (const r of this.ast.refs || []) {
        const fk = tKey(r.from.schema, r.from.table).toLowerCase();
        const refk = tKey(r.to.schema, r.to.table).toLowerCase();
        if (fk === tk && byKey.has(refk) && refk !== tk) {
          d = Math.max(d, visit(refk, stack) + 1);
        }
      }
      stack.delete(tk);
      depth.set(tk, d);
      return d;
    };
    for (const t of tables) visit(tKey(t.schema, t.name).toLowerCase());

    const layers = new Map();
    for (const t of tables) {
      const k = tKey(t.schema, t.name);
      const d = depth.get(k.toLowerCase()) || 0;
      if (!layers.has(d)) layers.set(d, []);
      layers.get(d).push(t);
    }

    const pos = {};
    const gapX = 90;
    const gapY = 42;
    const sorted = [...layers.keys()].sort((a, b) => a - b);
    sorted.forEach((d, colIdx) => {
      let y = 40;
      for (const t of layers.get(d)) {
        pos[tKey(t.schema, t.name)] = { x: 40 + colIdx * (CARD_W + gapX), y };
        y += cardHeight(t) + gapY;
      }
    });
    this.positions = pos;
    if (notify && this.cb.onPositionsChange) this.cb.onPositionsChange(this.positions);
    this.render();
    this.fit();
  }

  fit() {
    const tables = this.ast.tables || [];
    if (!tables.length) { this.view = { x: 40, y: 40, scale: 1 }; this._applyTransform(); return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of tables) {
      const p = this.positions[tKey(t.schema, t.name)] || { x: 0, y: 0 };
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + CARD_W);
      maxY = Math.max(maxY, p.y + cardHeight(t));
    }
    const rect = this.svg.getBoundingClientRect();
    const w = Math.max(200, rect.width || 800);
    const h = Math.max(200, rect.height || 500);
    const pad = 50;
    const scale = Math.max(0.25, Math.min(1.4, Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxY - minY))));
    this.view.scale = scale;
    this.view.x = (w - (maxX - minX) * scale) / 2 - minX * scale;
    this.view.y = (h - (maxY - minY) * scale) / 2 - minY * scale;
    this._applyTransform();
  }

  zoom(factor) {
    const rect = this.svg.getBoundingClientRect();
    const cx = (rect.width || 800) / 2;
    const cy = (rect.height || 500) / 2;
    const next = Math.max(0.2, Math.min(3, this.view.scale * factor));
    const ratio = next / this.view.scale;
    this.view.x = cx - (cx - this.view.x) * ratio;
    this.view.y = cy - (cy - this.view.y) * ratio;
    this.view.scale = next;
    this._applyTransform();
  }

  focusTable(key) {
    this.selectedTable = key;
    const p = this.positions[key];
    const t = (this.ast.tables || []).find((x) => tKey(x.schema, x.name) === key);
    if (p && t) {
      const rect = this.svg.getBoundingClientRect();
      this.view.x = (rect.width || 800) / 2 - (p.x + CARD_W / 2) * this.view.scale;
      this.view.y = (rect.height || 500) / 2 - (p.y + cardHeight(t) / 2) * this.view.scale;
    }
    this.render();
  }

  _applyTransform() {
    const g = this.svg.querySelector('#erRoot');
    if (g) g.setAttribute('transform', `translate(${this.view.x},${this.view.y}) scale(${this.view.scale})`);
    const pct = document.getElementById('zPct');
    if (pct) pct.textContent = `${Math.round(this.view.scale * 100)}%`;
  }

  _escape(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  _buildMarkup(forExport = false) {
    const tables = this.ast.tables || [];
    const tblMap = new Map(tables.map((t) => [tKey(t.schema, t.name).toLowerCase(), t]));
    const fkCols = new Set();
    const neighbors = new Set();
    for (const r of this.ast.refs || []) {
      const fk = tKey(r.from.schema, r.from.table).toLowerCase();
      const tk = tKey(r.to.schema, r.to.table).toLowerCase();
      for (const c of r.from.columns || []) fkCols.add(`${fk}.${c.toLowerCase()}`);
      if (this.selectedTable) {
        const sel = this.selectedTable.toLowerCase();
        if (fk === sel) neighbors.add(tk);
        if (tk === sel) neighbors.add(fk);
      }
    }

    const colY = (table, colName) => {
      const idx = (table.columns || []).findIndex((c) => c.name.toLowerCase() === String(colName || '').toLowerCase());
      return HEAD_H + (idx >= 0 ? idx : 0) * ROW_H + ROW_H / 2;
    };

    const edgeSvg = (this.ast.refs || []).map((r, ri) => {
      const fKey = tKey(r.from.schema, r.from.table);
      const toKey = tKey(r.to.schema, r.to.table);
      const ft = tblMap.get(fKey.toLowerCase());
      const tt = tblMap.get(toKey.toLowerCase());
      if (!ft || !tt) return '';
      const fp = this.positions[tKey(ft.schema, ft.name)] || { x: 0, y: 0 };
      const tp = this.positions[tKey(tt.schema, tt.name)] || { x: 0, y: 0 };
      const fy = fp.y + colY(ft, r.from.columns[0]);
      const ty = tp.y + colY(tt, r.to.columns[0]);

      const rightToLeft = fp.x + CARD_W < tp.x;
      const fx = rightToLeft ? fp.x + CARD_W : fp.x;
      const tx = rightToLeft ? tp.x : tp.x + CARD_W;
      const dirF = rightToLeft ? 1 : -1;
      const dirT = rightToLeft ? -1 : 1;
      const dist = Math.max(50, Math.abs(tx - fx) * 0.5);
      const d = `M ${fx} ${fy} C ${fx + dirF * dist} ${fy}, ${tx + dirT * dist} ${ty}, ${tx} ${ty}`;

      const hi = this.selectedTable && (fKey.toLowerCase() === this.selectedTable.toLowerCase() || toKey.toLowerCase() === this.selectedTable.toLowerCase());
      const stroke = forExport ? (hi ? '#0284c7' : '#64748b') : (hi ? 'var(--edge-hi)' : 'var(--edge-color)');
      const label = `${r.name ? `${r.name}: ` : ''}${fKey}.${r.from.columns.join(',')} ${r.relation} ${toKey}.${r.to.columns.join(',')}${r.onDelete ? ` [delete: ${r.onDelete}]` : ''}`;

      // 鴉足符號
      const crowAt = (x, y, dir, many) => {
        if (many) return `<path d="M ${x} ${y} L ${x + dir * 10} ${y - 6} M ${x} ${y} L ${x + dir * 10} ${y + 6} M ${x} ${y} L ${x + dir * 10} ${y}" stroke="${stroke}" stroke-width="1.5" fill="none"/>`;
        return `<path d="M ${x + dir * 8} ${y - 6} L ${x + dir * 8} ${y + 6}" stroke="${stroke}" stroke-width="1.6" fill="none"/>`;
      };
      const manyFrom = r.relation === '>' || r.relation === '<>';
      const manyTo = r.relation === '<' || r.relation === '<>';

      return `<g class="er-edge" data-ref="${ri}" style="cursor:pointer">
        <title>${this._escape(label)}</title>
        <path d="${d}" fill="none" stroke="transparent" stroke-width="12"/>
        <path d="${d}" fill="none" stroke="${stroke}" stroke-width="${hi ? 2.4 : 1.5}" ${hi ? '' : 'opacity="0.82"'}/>
        ${crowAt(fx, fy, dirF, manyFrom)}
        ${crowAt(tx, ty, dirT, manyTo)}
      </g>`;
    }).join('');

    const cardSvg = tables.map((t) => {
      const k = tKey(t.schema, t.name);
      const p = this.positions[k] || { x: 0, y: 0 };
      const h = cardHeight(t);
      const sel = this.selectedTable && this.selectedTable.toLowerCase() === k.toLowerCase();
      const relHi = this.selectedTable && neighbors.has(k.toLowerCase());
      const bg = forExport ? '#ffffff' : 'var(--card-bg)';
      const border = forExport ? (sel ? '#0284c7' : '#cbd5e1') : (sel ? 'var(--edge-hi)' : relHi ? 'var(--accent)' : 'var(--card-border)');
      const headBg = t.headerColor || (forExport ? '#1f4e79' : 'var(--card-head)');
      const fg = forExport ? '#1e293b' : 'var(--fg)';
      const muted = forExport ? '#64748b' : 'var(--fg-faint)';

      const rows = (t.columns || []).map((c, ci) => {
        const y = HEAD_H + ci * ROW_H;
        const isFk = fkCols.has(`${k.toLowerCase()}.${c.name.toLowerCase()}`);
        const badge = c.pk ? 'PK' : isFk ? 'FK' : c.unique ? 'UQ' : '';
        const bColor = c.pk ? '#d97706' : isFk ? '#0284c7' : '#64748b';
        return `<g transform="translate(0,${y})">
          <rect x="0" y="0" width="${CARD_W}" height="${ROW_H}" fill="transparent"/>
          ${badge ? `<text x="10" y="16" font-size="9.5" font-weight="700" fill="${bColor}" font-family="monospace">${badge}</text>` : ''}
          <text x="32" y="16" font-size="12" fill="${fg}" font-family="system-ui, sans-serif">${this._escape(c.name)}</text>
          <text x="${CARD_W - 10}" y="16" font-size="10.5" fill="${muted}" text-anchor="end" font-family="monospace">${this._escape(c.type)}</text>
        </g>`;
      }).join('');

      return `<g class="er-card" data-key="${this._escape(k)}" transform="translate(${p.x},${p.y})" style="cursor:grab">
        <rect x="0" y="0" width="${CARD_W}" height="${h}" rx="7" fill="${bg}" stroke="${border}" stroke-width="${sel ? 2.4 : 1.2}"/>
        <path d="M 0 7 Q 0 0 7 0 L ${CARD_W - 7} 0 Q ${CARD_W} 0 ${CARD_W} 7 L ${CARD_W} ${HEAD_H} L 0 ${HEAD_H} Z" fill="${headBg}"/>
        <text x="12" y="22" font-size="13" font-weight="600" fill="#ffffff" font-family="system-ui, sans-serif">${this._escape(k)}</text>
        ${rows}
      </g>`;
    }).join('');

    return `${edgeSvg}${cardSvg}`;
  }

  render() {
    this.svg.innerHTML = `<g id="erRoot" transform="translate(${this.view.x},${this.view.y}) scale(${this.view.scale})">${this._buildMarkup(false)}</g>`;
    const pct = document.getElementById('zPct');
    if (pct) pct.textContent = `${Math.round(this.view.scale * 100)}%`;
  }

  /** 產出獨立可匯出的 SVG 字串 */
  exportSvgString() {
    const tables = this.ast.tables || [];
    let minX = 0, minY = 0, maxX = 800, maxY = 600;
    if (tables.length) {
      minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
      for (const t of tables) {
        const p = this.positions[tKey(t.schema, t.name)] || { x: 0, y: 0 };
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + CARD_W); maxY = Math.max(maxY, p.y + cardHeight(t));
      }
    }
    const pad = 40;
    const w = Math.max(200, maxX - minX + pad * 2);
    const h = Math.max(200, maxY - minY + pad * 2);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX - pad} ${minY - pad} ${w} ${h}" style="background:#f8fafc">${this._buildMarkup(true)}</svg>`;
  }

  _bindEvents() {
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.svg.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const next = Math.max(0.2, Math.min(3, this.view.scale * factor));
      const ratio = next / this.view.scale;
      this.view.x = mx - (mx - this.view.x) * ratio;
      this.view.y = my - (my - this.view.y) * ratio;
      this.view.scale = next;
      this._applyTransform();
    }, { passive: false });

    this.svg.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const target = /** @type {Element} */ (e.target);
      const edge = target.closest('.er-edge');
      if (edge) {
        const ri = Number(edge.getAttribute('data-ref'));
        if (this.cb.onSelectRef) this.cb.onSelectRef(ri);
        return;
      }
      const card = target.closest('.er-card');
      if (card) {
        const key = card.getAttribute('data-key');
        const p = this.positions[key] || { x: 0, y: 0 };
        this.selectedTable = key;
        this.drag = { type: 'card', key, startX: e.clientX, startY: e.clientY, origX: p.x, origY: p.y, moved: false };
        this.render();
        if (this.cb.onSelectTable) this.cb.onSelectTable(key);
        return;
      }
      this.selectedTable = null;
      this.drag = { type: 'pan', startX: e.clientX, startY: e.clientY, origX: this.view.x, origY: this.view.y, moved: false };
      this.svg.classList.add('panning');
      this.render();
      if (this.cb.onSelectTable) this.cb.onSelectTable(null);
    });

    this.svg.addEventListener('dblclick', (e) => {
      const card = /** @type {Element} */ (e.target).closest('.er-card');
      if (card && this.cb.onEditTable) this.cb.onEditTable(card.getAttribute('data-key'));
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.startX;
      const dy = e.clientY - this.drag.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this.drag.moved = true;
      if (this.drag.type === 'pan') {
        this.view.x = this.drag.origX + dx;
        this.view.y = this.drag.origY + dy;
        this._applyTransform();
      } else {
        this.positions[this.drag.key] = {
          x: Math.round(this.drag.origX + dx / this.view.scale),
          y: Math.round(this.drag.origY + dy / this.view.scale),
        };
        this.render();
      }
    });

    window.addEventListener('mouseup', () => {
      if (!this.drag) return;
      if (this.drag.type === 'card' && this.drag.moved && this.cb.onPositionsChange) {
        this.cb.onPositionsChange(this.positions);
      }
      this.drag = null;
      this.svg.classList.remove('panning');
    });
  }
}
