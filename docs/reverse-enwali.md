# 蓝猫估值助手（enwali.com）逆向结论

> 目标：研究其是否「后端自算」、还原数据结构与公式，用于自建更精确的海外基金估值系统。
> 说明：仅用于算法学习与自建系统，不依赖其加密接口作为生产数据源。

## 1. 总体架构判断

| 层级 | 结论 |
|------|------|
| 前端 | Vite + React SPA（`/assets/index-*.js`），负责展示、会话口径切换、字段解压 |
| 后端 | Finlens 服务，**服务端完成估值计算**，接口返回已算好的 `changePercent` / `nav` |
| 传输 | `X-Finlens-Enc: 1`，响应体 `{"d":"<base64>"}` 为加密载荷 |
| 限流 | 高频访问返回 429；站点公告称网页端因爬取逐渐停用，引导小程序 |

**结论：估值是后端算好再下发，不是浏览器里现算。**  
前端只有：解密 → 短字段展开 → 盘前/盘中/盘后/夜盘标签 → 持仓贡献展示。

## 2. 接口清单（`/api/v3`）

| 方法 | 路径 | 作用 |
|------|------|------|
| GET | `/config` | 站点配置（加密） |
| GET | `/announcement` | 公告 |
| GET | `/funds` | 基金列表（精简：代码/名称/三档估值） |
| GET | `/funds/{code}` | 基金详情（含 holdings + 个股三态行情） |
| GET | `/market-indices` | 纳指/纳指100/标普等 |
| GET | `/fund-purchase-limits` | 限购清单 |
| POST | `/watchlist/sync` | 自选同步 |
| POST | `/metrics/report` | 埋点 |
| POST | `/activity/report` | 活跃度 |

请求头关键字段：

- `X-Finlens-Client-Source: pwa`
- `X-Finlens-User-Id: pwa-...`
- `X-Finlens-Client-Version`（vary 缓存）

## 3. 解密算法（前端还原）

硬编码密钥（前端可见，仅防简单爬虫）：

```text
finlens-change-me-and-rotate-often
```

算法（HMAC-SHA256 流密码 XOR）：

1. `raw = base64_decode(d)`
2. `iv = raw[0:16]`，`ct = raw[16:]`
3. 对 `i = 0..ceil(len(ct)/32)-1`：  
   `block_i = HMAC_SHA256(key, iv || uint32_be(i))`
4. `keystream = concat(block_i)[:len(ct)]`
5. `plaintext = ct XOR keystream` → UTF-8 JSON

短字段压缩表（节选）：

| 短键 | 全名 |
|------|------|
| c | code |
| n | name |
| pe / te / re | previousTradingDayEstimate / todayEstimate / realtimeEstimate |
| cp | changePercent |
| cw | coverageWeight |
| h | holdings |
| w | weight |
| q | valuationQuotes |
| la / ld | dailyLimitAmount / dailyLimitDisplay |
| ps / rs | purchaseStatus / redeemStatus |

## 4. 三档估值语义

| 字段 | UI 文案 | 含义（实测） |
|------|---------|--------------|
| `previousTradingDayEstimate` | 收盘估值 | 常为 `source=official_nav` 的官方净值涨跌；`isPublish=1` 表示已公布 |
| `todayEstimate` | （当日口径） | 持仓加权：`source=holding_today` |
| `realtimeEstimate` | 实时估值 | 持仓加权：`source=holding_realtime`；盘前时与 today 相同 |

列表层示例：

```json
{
  "code": "012922",
  "name": "易方达全球成长精选",
  "previousTradingDayEstimate": { "date": "2026-07-08", "changePercent": -0.22, "isPublish": 1 },
  "todayEstimate": { "date": "2026-07-09", "changePercent": 3.6974 },
  "realtimeEstimate": { "date": "2026-07-09", "changePercent": 3.6974 }
}
```

## 5. 核心公式（已用 012922 详情交叉验证）

对持仓列表：

```text
estimateChange% = Σ (weight_i × stockChange%_i) / 100
coverageWeight  = Σ weight_i   （有有效行情的持仓权重之和）
```

012922 实测：

- holdings 覆盖权重 `83.16`
- `Σ(w×cp)/100 = 3.6974` **等于** `todayEstimate.changePercent` / `realtimeEstimate.changePercent`
- 收盘档 `previousTradingDay` 用官方净值 `-0.22`，**不是**持仓加权（当日官方净值已公布时）

个股行情三态：

```json
"valuationQuotes": {
  "previousTradingDay": { "source": "close", "changePercent": 1.02 },
  "today": { "source": "pre_market", "changePercent": 2.1099 },
  "realtime": { "source": "pre_market", "changePercent": 2.1099 }
}
```

## 6. 美股会话划分（前端 `America/New_York`）

| 纽约时间 | 标签 |
|----------|------|
| 04:00–09:30 | 盘前 preMarket |
| 09:30–16:00 | 盘中 regular |
| 16:00–20:00 | 盘后 postMarket |
| 20:00–次日 04:00（交易日夜） | 夜盘&亚盘 overnight |
| 其余 | 休市 closed |

实时估值按钮文案会动态变成「盘前 / 盘中 / 盘后 / 夜盘&亚盘」。

## 7. 限购数据

来源标注：`eastmoney_purchase_status`  
字段：`purchaseStatus`（开放申购 / 限大额 / 暂停申购）、`dailyLimitAmount`、`minPurchaseAmount`、昨日限额对比等。

东方财富同源字段：

- `SGZT` / `SGZTMARK` / `TRADEMARKLIST`
- `MAXSG` / `MINSG` / `MINDT`

## 8. 指数数据

`market-indices` 使用东方财富 secId：`100.NDX`、`100.NDX100`、`100.SPX`，`source=eastmoney_quote`。

## 9. 自建系统如何「学它并更精确」

1. **服务端自算**（不爬蓝猫密文接口）  
2. **主模型**：季报/年报持仓加权 + 美股盘前/盘中/盘后行情  
3. **辅助模型**：指数/ETF 代理（联接基金空持仓时）、天天基金 `fundgz` 对照  
4. **精度增强**：  
   - 覆盖率不足时用指数补全未覆盖权重  
   - 区分 rawChange 与展示 round  
   - 汇率 `fxChangePercent` 预留位（美股资产折人民币）  
   - 官方净值公布后收盘档切换为 `official_nav`  
5. **CF 最大化**：Cron 预计算写 KV；边缘只读；按会话调整刷新频率

## 10. 证据文件

- `research/funds_expanded.json` — 79 只基金列表  
- `research/fund_012922_012922.json` — 持仓加权验证样本  
- `research/limits_expanded.json` — 限购全量  
