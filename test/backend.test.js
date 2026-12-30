'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createCtx } = require('./mock-ctx');
const ext = require('../backend/index');

describe('dbml backend IPC and exchange', () => {
  it('initializes with sample doc, imports tooldock.text, and shares column catalog', async () => {
    const env = createCtx();
    try {
      ext.activate(env.ctx);
      const init = await env.invoke('init');
      assert.equal(init.docs.length, 1);

      const imported = await ext.importText(env.ctx, {
        title: 'From SQLite',
        payload: { mime: 'text/x-dbml', filename: 'sqlite.dbml', text: 'Table t1 { id int [pk]\n name text }' },
      });
      assert.equal(imported.status, 'imported');
      assert.equal(env.calls.emit.some(([e]) => e === 'doc.imported'), true);

      const res = await env.invoke('dbml.shareCatalog', {
        text: 'Table t1 { id int [pk]\n name text [note: \'hello\'] }',
        filter: '',
        title: 'T1',
      });
      assert.equal(res.status, 'delivered');
      assert.equal(env.calls.share[0].type, 'tooldock.table');
      assert.equal(env.calls.share[0].payload.rows.length, 2);
    } finally {
      env.cleanup();
    }
  });
});
