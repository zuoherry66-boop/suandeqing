import assert from 'node:assert/strict';
import test from 'node:test';
import { handleMcpMessage, MCP_TOOLS } from '../lib/mcp.mjs';
import { normalizeByok } from '../lib/llm.mjs';

test('MCP initialize / ping / tools/list', async () => {
  const init = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(init.result.serverInfo.name, 'suandeqing');
  assert.ok(init.result.capabilities.tools);

  const ping = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(ping.result, {});

  const list = await handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const names = list.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['analyze_inquiry', 'buyer_due_diligence', 'calculate_profit']);
  for (const tool of MCP_TOOLS) {
    assert.ok(tool.description.length > 10);
    assert.equal(tool.inputSchema.type, 'object');
  }
});

test('MCP tools/call calculate_profit returns MCP text content', async () => {
  const res = await handleMcpMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'calculate_profit',
      arguments: {
        params: { quantity: 2000, countryCode: 'NL', unitFactoryCostRmb: 18, targetUnitPriceRmb: 35.1 },
      },
    },
  });
  assert.equal(res.result.content[0].type, 'text');
  const payload = JSON.parse(res.result.content[0].text);
  assert.equal(payload.ok, true);
  assert.equal(payload.profitResult.status, 'calculated');
});

test('MCP unknown method / tool / notification handling', async () => {
  const unknown = await handleMcpMessage({ jsonrpc: '2.0', id: 5, method: 'nope/nope' });
  assert.equal(unknown.error.code, -32601);

  const badTool = await handleMcpMessage({
    jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'nope', arguments: {} },
  });
  assert.equal(badTool.error.code, -32602);

  const notif = await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);

  const missingArg = await handleMcpMessage({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'analyze_inquiry', arguments: {} },
  });
  assert.equal(missingArg.result.isError, true);
});

test('BYOK normalize: valid config, invalid rejected, metadata host blocked', () => {
  const ok = normalizeByok({ baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: 'sk-test', model: 'qwen-flash' });
  assert.equal(ok.name, 'byok');
  assert.equal(ok.model, 'qwen-flash');
  assert.ok(ok.url.endsWith('/chat/completions'));

  assert.equal(normalizeByok(null), null);
  assert.equal(normalizeByok({ baseUrl: 'https://x.example/v1', apiKey: '', model: 'm' }), null);
  assert.equal(normalizeByok({ baseUrl: 'not-a-url', apiKey: 'k', model: 'm' }), null);
  assert.equal(normalizeByok({ baseUrl: 'ftp://x.example/v1', apiKey: 'k', model: 'm' }), null);
  assert.equal(normalizeByok({ baseUrl: 'http://169.254.169.254/latest', apiKey: 'k', model: 'm' }), null);
});
