/**
 * MCP (Model Context Protocol) Streamable HTTP endpoint for 算得清.
 * Stateless JSON-RPC 2.0: initialize / ping / tools/list / tools/call.
 * Lets MCP clients (Claude, Cursor, etc.) call buyer due diligence and
 * deterministic profit calculation as tools. No session state is kept;
 * an optional per-call `byok` argument lets callers bring their own
 * OpenAI-compatible model key for the extraction step (never stored/logged).
 */
import { calculateProfit } from './profit-engine.mjs';
import { runBuyerDueDiligence, runInquiryPipeline } from './pipeline.mjs';
import { enforceHonestyPolicy } from './verifier.mjs';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

const BYOK_SCHEMA = {
  type: 'object',
  description:
    '可选：自带 OpenAI 兼容模型配置（BYOK），仅用于本次请求的询盘提取，不保存、不记录日志。不填则使用服务端默认模型。',
  properties: {
    baseUrl: { type: 'string', description: 'OpenAI 兼容接口地址，如 https://dashscope.aliyuncs.com/compatible-mode/v1' },
    apiKey: { type: 'string', description: '模型服务商 API Key（仅本次请求使用）' },
    model: { type: 'string', description: '模型名，如 qwen-flash / gpt-4o-mini' },
  },
  required: ['baseUrl', 'apiKey', 'model'],
  additionalProperties: false,
};

export const MCP_TOOLS = [
  {
    name: 'analyze_inquiry',
    description:
      '完整分析一条外贸买家询盘：结构化提取字段与追问清单 → 五项买家背调（主体/经营/官网一致性/负面舆情/口碑，带来源与时间，查不到写「公开渠道无法确认」）→ 确定性公式利润测算（关税、VAT 单列、隐性成本区间）→ 双语报价草稿。只生成草稿，不自动发信。',
    inputSchema: {
      type: 'object',
      properties: {
        inquiryText: { type: 'string', description: '买家询盘原文（中英文均可）' },
        fastMode: { type: 'boolean', description: '极速背调模式（减少检索），默认 false' },
        forceLive: { type: 'boolean', description: '强制实时检索（跳过内置 Demo 快照），默认 false' },
        demoId: { type: 'string', description: '可选：内置 Demo 案例 id' },
        byok: BYOK_SCHEMA,
      },
      required: ['inquiryText'],
      additionalProperties: false,
    },
  },
  {
    name: 'buyer_due_diligence',
    description:
      '只做买家背调：按公司名/官网/邮箱域名核验主体存在、经营状态、官网一致性、负面舆情与诉讼、合作口碑五项，每项带来源链接与时间；查不到明确写「公开渠道无法确认」，绝不把「没查到」说成「没问题」。结果经诚实红线校验（无来源链接的结论会被降级）。',
    inputSchema: {
      type: 'object',
      properties: {
        companyName: { type: 'string', description: '买家公司全称（英文优先）' },
        website: { type: 'string', description: '买家官网域名或 URL' },
        emailDomain: { type: 'string', description: '买家邮箱域名，如 example.com' },
        paymentFlags: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：已知的付款红旗信号（如个人账户收款、COD 无定金）',
        },
        fastMode: { type: 'boolean', description: '极速模式，默认 false' },
        forceLive: { type: 'boolean', description: '强制实时检索，默认 false' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'calculate_profit',
    description:
      '确定性公式利润测算（纯函数、零模型参与）：按数量、出厂价、运费、目的国关税与 VAT（默认单列为现金流占用）、合规费、退货率/汇损/清关杂费隐性成本区间，算出收入、总成本、净利润、净利率与盈亏平衡单价。缺数量或目的国时返回 insufficient_data，绝不编造。',
    inputSchema: {
      type: 'object',
      properties: {
        params: {
          type: 'object',
          description: '测算参数对象',
          properties: {
            quantity: { type: 'number', description: '订单数量（件）' },
            countryCode: { type: 'string', description: '目的国代码：DE/NL/IT/FR/ES/GB/SG/MY' },
            unitFactoryCostRmb: { type: 'number', description: '单件出厂成本（人民币）' },
            targetUnitPriceRmb: { type: 'number', description: '目标成交单价（人民币）' },
            freightTotalRmb: { type: 'number', description: '头程运费总额（人民币）' },
            insuranceTotalRmb: { type: 'number', description: '保险费总额（人民币）' },
            complianceCostRmb: { type: 'number', description: '合规认证费（人民币）' },
            dutyRate: { type: 'number', description: '关税率（小数，如 0.04）；不填用目的国默认' },
            vatRate: { type: 'number', description: '进口 VAT 税率（小数）；不填用目的国默认' },
            vatAsCost: { type: 'boolean', description: '是否把进口 VAT 并入成本（默认单列不计入）' },
            returnRate: { type: 'number', description: '退货率假设（小数，默认 0.03）' },
            fxLossRate: { type: 'number', description: '汇损率假设（小数，默认 0.015）' },
            customsMiscBaseRmb: { type: 'number', description: '清关查验杂费基准（人民币）' },
            fxRates: {
              type: 'object',
              description: '参考汇率 { USD, EUR }（1 外币 = ? 人民币）',
              properties: { USD: { type: 'number' }, EUR: { type: 'number' } },
            },
            foreignTargetPrice: {
              type: 'object',
              description: '外币目标单价 { currency: USD|EUR, amount }',
              properties: {
                currency: { type: 'string', enum: ['USD', 'EUR'] },
                amount: { type: 'number' },
              },
            },
          },
          additionalProperties: true,
        },
      },
      required: ['params'],
      additionalProperties: false,
    },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolTextResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

async function callTool(name, args = {}) {
  if (name === 'analyze_inquiry') {
    const inquiryText = String(args.inquiryText || '').trim();
    if (!inquiryText) return toolTextResult('缺少必填参数 inquiryText（买家询盘原文）', true);
    const result = await runInquiryPipeline(inquiryText, {
      fastMode: Boolean(args.fastMode),
      forceLive: Boolean(args.forceLive),
      demoId: args.demoId || null,
      byok: args.byok || null,
    });
    return toolTextResult(result);
  }

  if (name === 'buyer_due_diligence') {
    const companyName = String(args.companyName || '').trim();
    const website = String(args.website || '').trim();
    const emailDomain = String(args.emailDomain || '').trim();
    if (!companyName && !website && !emailDomain) {
      return toolTextResult('companyName / website / emailDomain 至少填一个', true);
    }
    const dueDiligence = await runBuyerDueDiligence(
      { companyName, website, emailDomain },
      Array.isArray(args.paymentFlags) ? args.paymentFlags : [],
      { fastMode: Boolean(args.fastMode), forceLive: Boolean(args.forceLive) },
    );
    const verified = enforceHonestyPolicy({ dueDiligence }, dueDiligence.allowedUrls || []);
    return toolTextResult({ ok: true, ...verified });
  }

  if (name === 'calculate_profit') {
    const params = args.params && typeof args.params === 'object' ? args.params : null;
    if (!params) return toolTextResult('缺少必填参数 params（测算参数对象）', true);
    return toolTextResult({ ok: true, profitResult: calculateProfit(params) });
  }

  return null; // unknown tool
}

/**
 * Handles one JSON-RPC message. Returns a response object, or null for
 * notifications (caller should reply HTTP 202 with no body).
 */
export async function handleMcpMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return rpcError(null, -32600, 'Invalid Request: expected a JSON-RPC 2.0 object');
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (typeof method !== 'string' || !method) {
    return isNotification ? null : rpcError(id, -32600, 'Invalid Request: missing method');
  }
  if (method.startsWith('notifications/')) return null;

  switch (method) {
    case 'initialize':
      return rpcResult(id, {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'suandeqing', title: '算得清 · 外贸询盘背调与真实利润测算', version: '2.0.0' },
        instructions:
          '先验买家底细，再算真实利润。analyze_inquiry 做完整分析，buyer_due_diligence 只背调，calculate_profit 只算账。背调查不到会写「公开渠道无法确认」，不代表对方安全。',
      });
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: MCP_TOOLS });
    case 'tools/call': {
      const name = params?.name;
      if (typeof name !== 'string' || !name) {
        return rpcError(id, -32602, 'Invalid params: tools/call requires params.name');
      }
      try {
        const result = await callTool(name, params.arguments || {});
        if (result === null) return rpcError(id, -32602, `Unknown tool: ${name}`);
        return rpcResult(id, result);
      } catch (error) {
        return rpcResult(id, toolTextResult(`工具执行失败：${error?.message || 'INTERNAL_ERROR'}`, true));
      }
    }
    default:
      return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export function mcpInfoPayload(origin = '') {
  const endpoint = `${origin}/mcp`;
  return {
    ok: true,
    name: 'suandeqing',
    title: '算得清 · MCP Server',
    description:
      '通过 MCP（Model Context Protocol）Streamable HTTP 调用算得清：买家背调、确定性利润测算与完整询盘分析。无状态 JSON-RPC 2.0，无需会话。',
    transport: 'streamable-http',
    endpoint,
    protocolVersion: MCP_PROTOCOL_VERSION,
    methods: ['initialize', 'ping', 'tools/list', 'tools/call'],
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    usage: {
      note: '在支持远程 MCP 的客户端中添加 HTTP 服务器，URL 填 endpoint 即可；也可直接 POST JSON-RPC。',
      clientConfigExample: {
        mcpServers: {
          suandeqing: { type: 'http', url: endpoint || 'https://<your-host>/mcp' },
        },
      },
      curlExample:
        "curl -X POST <endpoint> -H 'Content-Type: application/json' -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}'",
    },
    byok: 'analyze_inquiry 支持可选 byok 参数 { baseUrl, apiKey, model } 自带 OpenAI 兼容模型 Key，仅本次请求使用、不保存、不记录日志。',
  };
}
