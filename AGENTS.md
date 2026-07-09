# 全球基金实时估值

## 目录

- 工程根：`/Users/chuankangkk/Downloads/overseas-fund-valuation`
- 逆向证据：`research/`、`docs/reverse-enwali.md`
- Worker：`src/index.js`
- 引擎：`src/engine/*`
- 前端：`public/*`

## 运行

```bash
cd /Users/chuankangkk/Downloads/overseas-fund-valuation
npm install
npx wrangler kv namespace create global-fund-kv
# 把返回的 id 写入 wrangler.toml
npm run deploy
npx wrangler domains add fund.chuankangkk.top
# 或在 CF 控制台 Workers 自定义域绑定
```

## API

| 路径 | 说明 |
|------|------|
| GET `/api/session` | A股/美股会话 |
| GET `/api/indices` | 全球指数 |
| GET `/api/funds?cat=all\|overseas\|hot\|cn&page=&q=` | 列表 |
| GET `/api/funds/:code` | 详情持仓加权 |
| GET `/api/limits` | 限购 |
| GET `/api/refresh` | 触发重建 |

## 估值

- 列表：天天基金 `fundgz` 实时估算，缺失时用指数代理
- 详情：持仓加权 `Σ(w×cp)/100` + 指数补全 + fundgz 融合
- 口径：收盘(官方) / 当日 / 实时(盘前盘中盘后夜盘)

## 域名

目标：`https://fund.chuankangkk.top/`（Cloudflare）

## 风险

仅供参考，不构成投资建议。
