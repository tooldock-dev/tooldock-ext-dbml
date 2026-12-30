# DBML 編輯與查詢工具

ToolDock 擴充：零外部執行期相依的 DBML 查看、編輯、視覺化 ER 圖與結構查詢工具。

## 功能

- **DBML 語法高亮編輯器**：CodeMirror 6 自訂 DBML tokenizer，支援 `Project`、`Table`、`Ref`、`Enum`、`TableGroup`、`Note`、多行註解與反引號運算式，支援自動排版與行跳轉。
- **互動式 ER 關聯圖（SVG）**：依 `TableGroup` 與外鍵相依自動排版、拖曳卡片並記住位置、滾輪縮放與平移、鴉足（Crow's foot）關聯線，點擊雙向定位至程式碼。
- **視覺化編輯**：新增／修改／刪除資料表、欄位（型別、PK、NOT NULL、Unique、Increment、預設值、註解）、索引與外鍵關聯，並即時同步回 DBML 程式碼。
- **Schema 查詢與資料字典**：
  - 關鍵字全文搜尋與結構化篩選（`table:`、`col:`、`type:`、`pk:true`、`fk:true`、`has:note`、`group:`）
  - 欄位目錄表格（匯出 CSV 或以 `tooldock.table` 分享給報表產生器）
  - 最短 JOIN 路徑查詢並自動產生 `SELECT ... JOIN ...` SQL
  - 架構檢查（斷裂外鍵、重複表／欄位、缺少主鍵、孤立資料表）
- **雙向 SQL DDL 轉換**：DBML ↔ SQL DDL（Oracle / SQLite / H2 / PostgreSQL / MySQL），支援從 `.sql` 匯入。
- **匯出**：SVG 圖片、PNG 圖片、PDF（透過 `ctx.render.pdf`，舊版平台退回 HTML）資料字典。
- **跨工具整合**：接收 `tooldock.text`（`text/x-dbml`、`text/dbml`），可直接從 SQLite / H2 SQL 工具一鍵開啟。

## 開發

```bash
npm install
npm run build:editor
npm test
npm run validate
npm run pack
```
