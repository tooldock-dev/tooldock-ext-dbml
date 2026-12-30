'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const pkg = require('../package.json');

function createCtx({ settings = {}, storage = {} } = {}) {
  const schema = (pkg.tooldock.contributes && pkg.tooldock.contributes.configuration) || {};
  const values = { ...Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, v.default])), ...settings };
  const store = new Map(Object.entries(storage));
  const handlers = new Map();
  const commands = new Map();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), `${pkg.tooldock.id}-test-`));
  const calls = { emit: [], share: [] };
  const ctx = {
    extension: { id: pkg.tooldock.id, version: pkg.version, manifest: pkg.tooldock, path: path.join(__dirname, '..') },
    paths: { extension: path.join(__dirname, '..'), data, temp: data },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    ui: {
      handle: (name, fn) => { handlers.set(name, fn); return { dispose() { handlers.delete(name); } }; },
      emit: (e, p) => { calls.emit.push([e, p]); },
    },
    commands: { register: (id, fn) => { commands.set(id, fn); return { dispose() { commands.delete(id); } }; } },
    settings: { get: (k, d) => (values[k] === undefined ? d : values[k]) },
    storage: {
      get: (k, d) => (store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : d),
      set: (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); return true; },
    },
    window: {
      openView: async () => true,
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePath: '' }),
    },
    exchange: {
      create: (type, payload, meta) => ({ id: `x-${calls.share.length + 1}`, type, typeVersion: 1, payload, title: meta && meta.title }),
      share: async (p) => { calls.share.push(p); return { status: 'delivered', result: { status: 'imported' } }; },
    },
  };
  return {
    ctx,
    calls,
    invoke: async (name, ...args) => {
      const fn = handlers.get(name);
      if (!fn) throw new Error(`沒有註冊 ${name}`);
      return fn(...args);
    },
    cleanup: () => fs.rmSync(data, { recursive: true, force: true }),
  };
}

module.exports = { createCtx };
