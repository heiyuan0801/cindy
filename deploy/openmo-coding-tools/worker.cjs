'use strict';
const { createInterface } = require('node:readline');
const { resolveTool } = require('./cli.cjs');

const input = createInterface({ input: process.stdin });
input.on('line', line => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request?.id == null) return;
  const reply = request.method === 'coding/status'
    ? { result: { available: !!resolveTool() } }
    : { error: { code: -32601, message: 'Unknown method' } };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply }) + '\n');
});
