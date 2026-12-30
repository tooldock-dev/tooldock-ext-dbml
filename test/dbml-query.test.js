'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseDbml } = require('../backend/dbml-parser');
const { searchSchema, columnCatalog, tableRelations, findJoinPath, lintSchema } = require('../backend/dbml-query');
const { SAMPLE_DBML } = require('../backend/sample');

describe('dbml-query', () => {
  const ast = parseDbml(SAMPLE_DBML);

  it('supports keyword and structured search filters', () => {
    const pks = searchSchema(ast, 'pk:true');
    assert.equal(pks.columns.length, 5);

    const decimals = searchSchema(ast, 'type:decimal');
    assert.ok(decimals.columns.some((c) => c.column === 'salary'));
    assert.ok(decimals.columns.some((c) => c.column === 'total_amount'));

    const salesNotes = searchSchema(ast, 'group:銷售 has:note');
    assert.ok(salesNotes.columns.length >= 2);
    assert.ok(salesNotes.columns.every((c) => c.group === '銷售' && c.note));

    const catalog = columnCatalog(ast, 'fk:true');
    assert.ok(catalog.some((c) => c.column === 'dept_id'));
    assert.ok(catalog.some((c) => c.column === 'order_id'));
  });

  it('analyzes table relations and finds shortest multi-hop JOIN paths', () => {
    const rel = tableRelations(ast, 'orders');
    assert.equal(rel.outgoing.length, 2);
    assert.equal(rel.incoming.length, 1);

    const path = findJoinPath(ast, 'order_items', 'departments');
    assert.equal(path.found, true);
    assert.equal(path.hops.length, 3);
    assert.match(path.sql, /FROM order_items/);
    assert.match(path.sql, /JOIN orders ON order_items\.order_id = orders\.id/);
    assert.match(path.sql, /JOIN employees ON orders\.sales_emp_id = employees\.id/);
    assert.match(path.sql, /JOIN departments ON employees\.dept_id = departments\.id/);
  });

  it('lints broken refs, missing PK, duplicates, and isolated tables', () => {
    const broken = parseDbml(`
      Table a { x int }
      Table b { id int [pk] }
      Ref: a.missing_col > nope.id
    `);
    const issues = lintSchema(broken);
    assert.ok(issues.some((i) => i.code === 'NO_PK'));
    assert.ok(issues.some((i) => i.code === 'BROKEN_REF'));
    assert.ok(issues.some((i) => i.code === 'BROKEN_COL'));
    assert.ok(issues.some((i) => i.code === 'ISOLATED'));
  });
});
