# 算得清｜外贸询盘背调与真实利润测算 Agent

> 知乎黑客松 S3 · 湾区共创季（赛道 03：数字湾区 Agent / AI × 出海）
>
> **公网演示链接**：https://bwghenijwlbi.cloud.sealos.io

「算得清」是一个面向文创小商品外贸卖家的单页 Web Agent，坚持**先验买家底细、再算真实利润**。核心架构采用**「确定性底表 + 知乎实战帖驱动风控校准」双源耦合**：先以官方税率口径与纯函数财务底表算清显性刚性成本（CIF、进口关税、进口 VAT 现金流、认证费），再通过知乎外贸社区实战帖拉取真实踩坑案例（退货损耗、查验滞港、汇损）并绑定原文链接，直接驱动卖家在利润引擎中通过「退货率滑块 / 查验杂费 / HS 候选」完成风控参数校准，让社区实战经验落地为可计算的盈亏平衡价。

> **合规免责声明**：背调仅基于公开信息初筛，不构成商业征信或违约定论；报价草稿未含实时运费核价，须人工复核后发送。

---

## 1. 系统架构说明

```text
浏览器单页前端 (public/index.html + app.js)
   │  POST /api/analyze/stream (SSE, X-Accel-Buffering: no, 15s keep-alive 心跳)
   ▼
Node.js 原生 ESM 服务端 (server.mjs)
   ├── 1. 结构化提取 (lib/llm.mjs)
   │      优先级：阿里云百炼 (MODEL_*) → 自建 OpenAI 兼容备选网关 (FREELLM_*) → 本地规则兜底
   ├── 2. 并发检索与快照层 (lib/pipeline.mjs + lib/snapshots.mjs + lib/zhihu-api.mjs)
   │      - 内置 4 个 Demo（含 Moleskine S.r.l.、Leuchtturm Gruppe GmbH & Co. KG 真实公开主体模拟询盘）优先读取真实接口快照 (snapshots/demo-snapshots.json)，支持「强制实时重抓」
   │      - 自由输入询盘直连知乎开放平台 (zhihu_search / global_search / zhida)，30 分钟内存缓存去重
   │      - 海外公司背调构造英文检索词（official website / company registry / news），结果优先官网/维基/权威机构页，降权中文聚合站
   │      - 状态严格拆分：verified / abnormal_found / no_public_record / quota_exhausted / missing_entity
   ├── 3. 确定性利润引擎 (lib/profit-engine.mjs)
   │      - 纯函数财务计算（严禁 LLM 心算）：CIF、关税、进口 VAT 单列现金流（支持切换 DDP 计入成本）
   │      - 2–3 个 HS 编码候选、三档利润区间（保守/基准/乐观）与盈亏平衡价实时重算
   └── 4. 诚实红线硬校验 (lib/verifier.mjs)
          - 无本次真实检索 source_url 的 verified 条目强制降级为「公开渠道无法确认」
          - 禁用「靠谱/骗子/无风险」，仅输出合规分级文案
```

---

## 2. 启动、快照抓取与评测复现命令

```bash
# 1. 本地一条命令启动
cp .env.example .env       # 填入 ZHIHU_ACCESS_SECRET 与百炼 MODEL_API_KEY
npm start                  # 默认 http://127.0.0.1:4173/（平台注入 PORT 时自动监听 0.0.0.0:$PORT）

# 2. 语法检查与单元测试（单元测试隔离环境变量，零 API 配额消耗）
npm run check
npm test

# 3. 抓取内置 Demo + 3 家公开公司的真实接口快照（需知乎日额度未耗尽时执行）
npm run capture-snapshots  # 落盘 snapshots/demo-snapshots.json，绝不写入空/伪造数据

# 4. 复现三表定量评测报告（完整管线 vs 纯基线 LLM 对照）
npm run eval               # 导出 eval/reports/latest-report.md
```

---

## 3. 环境变量说明表

所有密钥均通过 `.env`（本地）或部署平台环境变量面板注入，严禁写入源码或提交到仓库。模板见 [`.env.example`](.env.example)。

| 变量名 | 是否必填 | 默认值 | 用途说明 |
|---|---|---|---|
| `HOST` | 否 | `127.0.0.1`（有 `PORT` 时自动 `0.0.0.0`） | 服务监听主机 |
| `PORT` | 否 | `4173` | 服务监听端口 |
| `ZHIHU_ACCESS_SECRET` | 推荐必填 | 空（降级模式） | 知乎开放平台 Access Secret（<https://developer.zhihu.com/profile> 申请） |
| `MODEL_BASE_URL` | 推荐必填 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 主模型通道：阿里云百炼 OpenAI 兼容地址 |
| `MODEL_API_KEY` | 推荐必填 | 空 | 主模型通道 API Key |
| `MODEL_NAME` | 否 | `qwen-flash` | 主模型通道模型名 |
| `FREELLM_BASE_URL` | 备选 | 空（按需配置） | 自建 OpenAI 兼容备选网关（环境变量配置） |
| `FREELLM_API_KEY` | 备选 | 空 | 自建 OpenAI 兼容备选网关 API Key |
| `FREELLM_MODEL` | 否 | `auto` | 自建 OpenAI 兼容备选网关模型名 |
| `KANSHAN_BASE_URL` / `KEY` / `MODEL` | 可选 | 空 | 可选扩展通道（看山工作台如有外部端点时填写） |
| `LLM_TIMEOUT_MS` | 否 | `25000` | 单次模型请求超时（毫秒） |
| `ZHIHU_TIMEOUT_MS` | 否 | `12000` | 知乎检索接口超时（毫秒） |
| `DUE_DILIGENCE_FAST_MODE` | 否 | `false` | 止损开关：设为 `true` 时将背调收缩为「主体存在 + 经营状态」两项 |

---

## 4. VAT 口径、截图素材位置与 Sealos 公网部署指南

- **VAT 口径说明**：系统默认按 **B2B 常规合规抵扣口径**将进口 VAT 单列为垫资现金流、不计入总成本；如走无抵扣的双清包税 DDP 模式，可在前端参数区直接勾选「将进口 VAT 并入成本」开关实时重算。
- **计划书与作品广场实测截图位置说明**（详见 [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md)）：
  - `docs/assets/shot-1-case1-kpi.png`：案例 1（Moleskine 模拟询盘）完整测算、真实主体背调 `verified` 卡片与 KPI 看板；
  - `docs/assets/shot-2-hs-slider.png`：知乎实战帖驱动风控校准——拖动「退货损耗率」滑块与切换 HS 编码候选后的三档利润实时重算；
  - `docs/assets/shot-3-zhihu-cards.png`：知乎社区避坑证据卡片 + 官方公开源引用对照区；
  - `docs/assets/shot-3b-zhida-supplement.png`：**知乎直答实测截图位置**（展示知乎开放平台 `zhida-fast-1p5` 补充参考区 `#zhidaBox` 的真实返回卡片与「非唯一依据」边界提示）；
  - `docs/assets/shot-4-case2-followup.png`、`shot-5-case3-redflag.png`、`shot-6-quote-dfm.png`：缺数量阻断追问、虚构红旗无法确认、只读双语报价与 DFM 建议。
- **Sealos 部署步骤**：
  1. 推送本仓库至 GitHub（已配置 `.gitignore`，确认 `.env` 未入库）。
  2. 登录 Sealos 控制台，通过 DevBox 拉取仓库运行 `npm start` 或使用内置 [`Dockerfile`](Dockerfile) 构建镜像后在「应用管理（App Launchpad）」创建应用。
  3. 绑定容器端口 **`4173`**，开启外网访问与 HTTPS 公网域名（SSE 已配置 `X-Accel-Buffering: no` 与 15s 心跳，兼容 Ingress/Nginx 反代）。
  4. 在 Sealos「环境变量」面板填入 `HOST=0.0.0.0`、`PORT=4173`、`ZHIHU_ACCESS_SECRET`、`MODEL_BASE_URL`、`MODEL_API_KEY`、`MODEL_NAME=qwen-flash`（及可选 `FREELLM_*`）。
  5. 访问 `https://<你的域名>/api/health` 确认返回 `{"ok":true}`，再依次点选 4 个 Demo 验收。
