# FundX · 全球基金实时估值

中国基金 · 海外 QDII · 热门基金全覆盖。  
**X（推特）信息流 + 股市终端风格**，盘前 / 盘中 / 盘后 / 夜盘分口径，限购金额清晰展示。

## 在线地址

| 环境 | 链接 |
|------|------|
| **自定义域** | https://fund.chuankangkk.top/ |
| **Workers 备用** | https://global-fund-valuation.2040168455.workers.dev/ |
| **GitHub** | https://github.com/1837620622/global-fund-valuation |

> 若自定义域仍显示 Vercel 的 `DEPLOYMENT_NOT_FOUND`，请把 DNS 从 Vercel CNAME 改为 Cloudflare Workers 路由（见下方部署）。

## 功能

- **分类**：全部 / 海外 / 热门 / 中国
- **三档口径**：实时 · 当日 · 收盘
- **会话**：A 股盘中 + 美股盘前/盘中/盘后/夜盘
- **估值**
  - 列表：天天基金 `fundgz` 分片写入 KV（适配 CF 子请求上限）
  - 详情：持仓加权 `Σ(权重 × 个股涨跌) / 100` + fundgz + 指数补全多源融合
- **限购**：申购状态、单日限额、起购金额（详情拉取）
- **关于弹窗**：投资风险声明 · 开发者信息 · 项目地址

## 估值方法说明

详见 `docs/valuation-methods.md`。

| 场景 | 策略 |
|------|------|
| 列表速度 | 东方财富排行 + 天天基金 fundgz |
| 详情精度 | 持仓加权（蓝猫同构公式，样本可交叉验证） |
| 多源校准 | 参考 [基估宝 real-time-fund](https://github.com/hzm0321/real-time-fund) 多源思想 |

## 技术栈

- Cloudflare Workers + Assets（静态前端）
- Workers KV（清单 / 估值分片缓存）
- 纯前端 X 风格 UI（响应式：iPhone / iPad / Windows）

## 本地开发

```bash
cd overseas-fund-valuation
npm install
npm run dev
```

浏览器打开终端提示的本地地址。

## 部署（Cloudflare）

```bash
# 已创建 KV 时确认 wrangler.toml 中 id 正确
npm run deploy
```

### 绑定 fund.chuankangkk.top

1. Cloudflare 控制台 → **Workers & Pages** → `global-fund-valuation`
2. **Settings → Domains & Routes → Add**  
   - 添加 Custom Domain：`fund.chuankangkk.top`  
   - 或使用 Route：`fund.chuankangkk.top/*` → 本 Worker
3. **DNS**（zone: `chuankangkk.top`）  
   - **删除** 指向 Vercel 的 `fund` CNAME（`*.vercel-dns-*.com`）  
   - 使用 Workers 自定义域时一般会自动写入正确记录  
   - 代理状态保持 **已代理（橙色云）**

当前 OAuth Token 仅有 `zone:read`，无法在本机自动改 DNS；需你在 CF 控制台手动删除 Vercel CNAME。

## API

| 路径 | 说明 |
|------|------|
| `GET /api/health` | 健康检查 |
| `GET /api/session` | A股/美股会话 |
| `GET /api/indices` | 全球指数 |
| `GET /api/funds?cat=all\|overseas\|hot\|cn&page=&q=` | 列表 |
| `GET /api/funds/:code` | 详情（持仓加权） |
| `GET /api/limits` | 限购缓存 |
| `GET /api/refresh` | 推进估值分片；`?full=1` 后台重建清单 |

## 目录结构

```text
overseas-fund-valuation/
├── public/           # 前端（X 风格）
├── src/
│   ├── index.js      # Worker 入口
│   ├── engine/       # 会话 / 公式 / 东财数据源
│   └── data/         # 种子基金
├── docs/             # 逆向与估值方法
├── research/         # 接口样本
├── wrangler.toml
└── README.md
```

## 开发者

| 项 | 信息 |
|----|------|
| 昵称 | 传康Kk / 万能程序员 |
| 微信 | 1837620622 |
| 邮箱 | chuankangkk1@gmail.com |
| 咸鱼 / B站 | 万能程序员 |

## 投资风险声明

本项目所有估值与行情数据**仅供学习与技术演示**，**不构成投资建议**。  
基金投资有风险，入市需谨慎。任何投资决策及盈亏**与开发者无关**，由使用者自行承担。

## License

MIT（学习交流；使用公开数据源时请遵守各平台服务条款）
