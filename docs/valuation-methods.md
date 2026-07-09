# 全球开源基金估值方法对比与选型

## 热门仓库怎么算

| 项目 | Stars 量级 | 主估值来源 | 补充能力 |
|------|------------|------------|----------|
| [x2rr/funds](https://github.com/x2rr/funds) | ~3.1k | 天天基金 `fundgz` JSONP | 自选/收益，不自算持仓 |
| [hzm0321/real-time-fund](https://github.com/hzm0321/real-time-fund) 基估宝 | ~1.5k | **多源**：fundgz / 新浪 ds2 / 新浪 ds3 / QDII 表 | 与官方涨跌比对选「最准源」；重仓展示 |
| [Ye-Yu-Mo/FundVal-Live](https://github.com/Ye-Yu-Mo/FundVal-Live) | ~510 | 持仓穿透加权 + 多源 fallback | 强调可审计公式 |
| 蓝猫 enwali（商业） | — | **服务端持仓加权** `Σ(w×Δ)/100` + 盘前盘后行情 | 加密 API；覆盖率字段 |
| WealthAgent 等 | 较少 | 按类型选策略：指数跟踪 / 持仓加权 | 类型分流 |

## 最合理策略（本项目采用）

1. **列表实时（默认最优速度）**  
   `天天基金 fundgz` → `gszzl` / `gsz`  
   这是国内使用最广、延迟最低的「官方级估算接口」，基估宝默认也是源 1。

2. **详情精确（可解释、可校验）**  
   ```
   holdings% = Σ (weight_i × stockChange%_i) / 100
   best = fuse(
     holdings  × 0.55~0.75（覆盖率越高权重越大）,
     fundgz    × 0.25~0.35,
     indexProxy× 0.05~0.15（未覆盖权重补全）
   )
   estNav = nav × (1 + best/100)
   ```
   与蓝猫 012922 样本交叉验证：`holdings%` 可精确复现其 today/realtime。

3. **收盘档**  
   有官方日涨跌 `RZDF/zzl` 时用官方；否则用昨日估算。

4. **会话标签**  
   A 股：盘前/盘中/盘后；美股：盘前/盘中/盘后/夜盘（纽约时间）。

5. **限购**  
   东方财富 `SGZT/MAXSG/TRADEMARKLIST`。

## 不采用的做法

- 仅爬蓝猫加密接口：不稳定、有 429、密钥会轮换。  
- 仅指数代理：主动管理误差大。  
- 仅持仓、无 fundgz：季报滞后 + 空仓指数联接会失真。
