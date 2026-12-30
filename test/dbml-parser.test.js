'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseDbml, serializeDbml, mutateAst } = require('../backend/dbml-parser');
const { SAMPLE_DBML } = require('../backend/sample');
const { toDbml: oracleToDbml } = require('../../tooldock-ext-oracle-sql/backend/dbml');

describe('dbml-parser', () => {
  it('parses sample DBML including Project, Enum, Table, indexes, TableGroup, Ref, and locations', () => {
    const ast = parseDbml(SAMPLE_DBML);
    assert.equal(ast.errors.length, 0);
    assert.equal(ast.project.name, '電商與人資示範系統');
    assert.equal(ast.enums.length, 1);
    assert.equal(ast.tables.length, 5);
    assert.equal(ast.tableGroups.length, 2);
    assert.equal(ast.refs.length, 4);
    assert.ok(ast.tables[0].loc.line > 1);

    // round-trip serialize -> re-parse
    const serialized = serializeDbml(ast);
    const ast2 = parseDbml(serialized);
    assert.equal(ast2.errors.length, 0);
    assert.equal(ast2.tables.length, ast.tables.length);
    assert.equal(ast2.refs.length, ast.refs.length);
  });

  it('parses actual DBML emitted by oracle-sql backend/dbml.js', () => {
    const { dbml } = oracleToDbml({
      title: 'HR',
      schemaPrefix: true,
      tables: [
        {
          owner: 'HR',
          name: 'EMPLOYEES',
          comment: 'Employee\nmaster',
          columns: [
            { name: 'ID', type: 'NUMBER(10)', nullable: false, identity: true, comment: 'PK id' },
            { name: 'CREATED_AT', type: 'TIMESTAMP(6) WITH TIME ZONE', nullable: false, default: 'SYSTIMESTAMP' },
          ],
          pk: ['ID'],
          uniques: [],
          indexes: [{ name: 'IDX_EMP_CT', unique: false, columns: ['CREATED_AT'] }],
          fks: [],
        },
      ],
    });
    const ast = parseDbml(dbml);
    assert.equal(ast.errors.length, 0);
    assert.equal(ast.tables.length, 1);
    assert.equal(ast.tables[0].schema, 'HR');
    assert.equal(ast.tables[0].name, 'EMPLOYEES');
    assert.equal(ast.tables[0].columns[1].type, 'TIMESTAMP(6) WITH TIME ZONE');
    assert.equal(ast.tables[0].note, 'Employee\nmaster');
  });

  it('parses inline refs, recovers from syntax errors, and mutates AST cleanly', () => {
    const bad = `
      Table a {
        id int [pk]
      }
      INVALID_BLOCK { x y }
      Table b {
        id int [pk]
        a_id int [ref: > a.id]
      }
    `;
    const ast = parseDbml(bad);
    assert.ok(ast.errors.length >= 1);
    assert.equal(ast.tables.length, 2);
    assert.equal(ast.refs.length, 1);

    const added = mutateAst(ast, { type: 'addTable', name: 'c', columns: [{ name: 'id', type: 'int', pk: true, notNull: true }] });
    assert.equal(added.tables.length, 3);
    const updated = mutateAst(added, { type: 'updateTable', tableKey: 'a', name: 'alpha' });
    assert.equal(updated.refs[0].to.table, 'alpha');
    const deleted = mutateAst(updated, { type: 'deleteTable', tableKey: 'alpha' });
    assert.equal(deleted.refs.length, 0);
  });
});
