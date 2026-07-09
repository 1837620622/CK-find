# FundX · 全球基金实时估值

中国 / 海外 / 热门基金实时估值。Cloudflare Workers 部署。

- 线上：https://fund.chuankangkk.top/
- 备用：https://global-fund-valuation.2040168455.workers.dev/

## 本地

```bash
npm install
npm run dev
npm run deploy
```

## 结构

```
public/     前端
src/        Worker 与估值引擎
wrangler.toml
```

数据仅供参考，不构成投资建议。
