<!-- PRISM-SEALED-HEADER-START -->
## [SELECTED-BRANCH: polar_rest+sprint_3wave+offline_token_gate+b_mbd_ed25519+b_3wave] SQLite 权威注入裁决头 (rev 1 · PROVISIONAL_COMMITTED)
- **权威主选路线**：`polar_rest+sprint_3wave+offline_token_gate+b_mbd_ed25519+b_3wave` — **polar_rest + sprint_3wave + offline_token_gate + b_mbd_ed25519 + b_3wave**
- **正交熔断契约**：`IF p95_frame_ms > 22.2 OR host_api_blocked == true -> pivot_to(polar_rest+sprint_3wave+offline_token_gate+b_polar+b_sub)`

| 实体.属性 | 权威量化值 / 结论 | 极性 | 证据等级 | 版本 | 出处 |
|---|---|---|---|---|---|
| `assumption.cn_solo_no_business_license` | [ASSUMPTION: cn_solo_no_business_license -> b_mbd_polar] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.hk_or_overseas_payout` | [ASSUMPTION: hk_or_overseas_payout -> b_polar] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.no_biz_license` | [ASSUMPTION: no_biz_license -> mbd_ed25519, polar_lk] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.overseas_aov_ge_9_9_usd` | [ASSUMPTION: overseas_aov_ge_9_9_usd -> paddle_overseas] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.polar_stripe_express_payout_e` | [ASSUMPTION: polar_stripe_express_payout_eligible -> b_mbd_polar] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.solo_cn_no_entity` | [ASSUMPTION: solo_cn_no_entity -> mbd_ed25519, paddle_mor] [ASSUMPTION: offline_first -> ed25519_pass] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.solo_cn_no_llc` | [ASSUMPTION: solo_cn_no_llc -> mbd_offline, paddle_overseas] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.solo_no_cn_llc` | [ASSUMPTION: SOLO_NO_CN_LLC -> polar_rest] [ASSUMPTION: OFFLINE_GRACE_7D -> offline_token_gate] | NEUTRAL | T5 | * | ai:gemini |
| `assumption.solo_no_license` | [ASSUMPTION: solo_no_license -> mbd_redeem, polar_mor] [ASSUMPTION: low_end_4x_3g -> tiered_offline]；408字节码与海报 | NEUTRAL | T5 | * | ai:gemini |
| `assumption.个人无执照且须` | [ASSUMPTION: 个人无执照且须offline_first -> B1_MBD_JOSE, M1_TOKEN_BRIDGE] | NEUTRAL | T5 | * | ai:gemini |
| `bundlebudget.additive` | `0MB` — WebCrypto+IDB+Canvas增量+0MB，0新增npm包(兼容@types/node@22.15.32)；验签ms与防回拨[待实测] | AFFIRMATIVE | T4 | 22.15.32 | https://github.com/nodejs/node/issues/54572 |
| `cloudflare.free_wall` | `10ms` — Workers 10万req/日、10ms CPU、128MB；KV写1000/日易撞墙，核销P95[待实测] | NEUTRAL | T2 | * | https://developers.cloudflare.com/kv/platform/limits/ |
| `cloudflared1.free_wall` | `500MB` — 免费版500万行读/天、10万行写/天、单库500MB；2026-09-01起超限直接报错失败 | NEUTRAL | T2 | 2026.09.01 | https://developers.cloudflare.com/d1/platform/pricing/ |
| `growth.xhs_bili_conv` | 小红书/B站自然流→微信3题海报→买断转化率与客诉率 [待实测] | NEUTRAL | T5 | 0.0.0 | N/A |
| `lemonsqueezy.shutdown` | 2026-11-16停新注册，2027-03-31停交易；Stripe Managed Payments仅支持37地且不提供License Key | NEUTRAL | T2 | 2026.11.16 | https://docs.lemonsqueezy.com/migration |
| `lemonsqueezy.sunset` | 2026-11-16关新注册, 2027-03-31停服 | NEUTRAL | T2 | * | https://docs.lemonsqueezy.com/migration |
| `lemonsqueezy.sunset` | 2026-11-16关新店，2027-03-31停服；Stripe Managed Payments不含卡密与文件交付 | NEUTRAL | T5 | 2026.11 | https://dealroom.co/news/173924-stripe-to-shut-down-lemon-squeezy-two-ye |
| `lemonsqueezy.停服死线` | LemonSqueezy 停服死线：`2026-11-16` 停新注册，`2027-03-31` 停服不延期；迁 Stripe Managed Payments 后仅支持 37 地且无原生卡密/文件交付 (`versio | NEUTRAL | T2 | * | https://docs.lemonsqueezy.com/migration |
| `mbd.fees_cycle` | `2%` — 面包多普通结算7天账期；面包多Pay费率2%+0.1元 | NEUTRAL | T5 | 2025.07 | https://mbd.pub/o/bread/aZmbmZw= |
| `mbd.webhook` | 个人免照无代码接入，支付成功事件 `charge_succeeded`；端侧验签耗时[待实测] | NEUTRAL | T5 | * | https://doc.mbd.pub/api/webhook-yi-bu-tong-zhi |
| `mianbaoduo.fee` | `6%` — 个人免营业执照；内容平台提现扣6%(5%服务费+1%渠道费)，面包多Pay费率¥0.1+2% | NEUTRAL | T5 | 2026.12.01 | https://p.mbd.pub/ |
| `mianbaoduo.oss_sdk` | 官方开源Node SDK与Webhook延迟[待实测] | NEUTRAL | T5 | * | https://mbd.pub/pm/ |
| `mianbaoduo.personal` | 个人免执照可用，2026抽成与卡密API限额[待实测] | NEUTRAL | T5 | * | https://p.mbd.pub/ |
| `mianbaoduo.policy` | 个人免执照可用，2026费率/提现/Webhook P95[待实测] | NEUTRAL | T5 | * | https://p.mbd.pub/ |
<!-- PRISM-SEALED-HEADER-END -->

# 面向 2026年12月下旬至2027年6月（27考研刚结束、国内高校高数/微积分/数据结构/OS期末周正处峰值、紧接北美/英澳Winter/Sp · 全生命周期调研主档案

### 1) 核心架构机制

**国内外免执照双轨收银 (`b_mbd_ed25519` + `polar_rest`)**：彻底规避 LemonSqueezy 停服断流。国内采用**面包多个人免执照静态卡密池**，构建期由本地 CLI（`node:crypto`）按 SKU 批量签发 `Base64URL(payload).Base64URL(Ed25519_sig)` 兑换码，端侧通过原生 WebCrypto `SubtleCrypto.verify("Ed25519")` 离线验签（`+0MB` 包体、0 后端写入）。海外具备港区/海外收款账户时直连 **Polar Starter MoR**；因 `@polar-sh/sdk@1.6.0` 强依赖 `Node>=24` 与本机 `@types/node@22.15.32` 冲突，客户端直接用原生 `fetch` 调免 Token 端点 `POST /v1/customer-portal/license-keys/validate`（锁死请求头 `Polar-Version: 2026-10`；未设 `limit_activations` 时禁调 `/activate` 防 `403`），核销后签发本地 `offline_grace=7d` 凭证。若无海外收款主体（Polar 依赖 Stripe Connect Express，不支持中国大陆个人提现），海外正交切换至 **Paddle Billing MoR**（支持个人经 Sumsub 1–3 工作日 KYC 及 Alipay/WeChat Pay，定价锚定 `>=\$9.9` 摊薄 `\$0.50` 固定费）。

**三波段买断阶梯与零预算获客飞轮 (`sprint_3wave` + `b_3wave`)**：顺应考季强脉冲与学生排斥订阅制（"without a subscription"）特征，全线采用买断制冲刺卡，按 `wave` 标签复用同一套本地引擎：

| 波段窗口 | 目标考季与能力裁剪 | 买断定价与通道 | 零预算获客飞轮 |
| :--- | :--- | :--- | :--- |
| **W1** 2026.12下–01 | 国内高数/微积分/数据结构/OS期末：仅开盲转录+符号/字节码验算+AST封印 | `¥19.9` / 14天（面包多离线卡密） | 小红书/B站发「手写错题AST防剧透遮罩 vs 看答案假会」实录，引流微信3题海报 |
| **W2** 2027.02–04 | 28考研高数+408一轮 & 北美/英澳春考：开启48h无提示变式双账本 | 国内 `¥69` / 180天；海外 `\$9.9` / 30天（Polar/Paddle） | B站27考研复盘帖挂早鸟卡；Reddit/Discord 学科社群发离线防作弊自测贴 |
| **W3** 2027.05–06 | 28考研408 C指针/OS强化 & 海外春夏季期末：全量字节码验算+双账本冲刺 | 国内 `¥49` / 60天；海外 `\$14.9` / 30天（Polar/Paddle） | 复用 W1/W2 到期只读双账本错题资产促复购，老带新闯关海报裂变 |

**最小工程漏斗、纯文本可测性与必砍清单 (`offline_token_gate`)**：
1. **确定性状态机**：`FREE(初始3题全功能体验)` -> `VIRAL(Canvas导出微信3题闯关海报，解锁+10题/7天或首套48h变式)` -> `SPRINT(Ed25519/Polar验签解锁expires_at, offline_grace=7d)` -> `EXPIRED(双账本降级只读促复购)`。
2. **本机兼容与 AI 闭环单测 (`cross_platform`)**：采用 IndexedDB 单事务 WAL（原子落盘 `entitlement` + `ledger48h` + `astSeal`，按幂等 `redeemId` 去重）与纯函数 `replayDeterministic(base, ops)`，剥离全局 DOM/网络状态，在 `@types/node@22.15.32` 与 `@playwright/test@1.53.2` 下以纯文本快照 100% 离线回归。
3. **必砍伪需求清单**：砍掉账号注册/OAuth登录、实时多端云同步与 KV/D1 云账本、连续包月扣费与自建发卡 Webhook 后端、社区排行榜/AI对话陪练、端侧 `>30MB` WASM OCR 重模型（防低端机 `<15fps`）及在线题库 CMS。
4. **熔断回退契约**：真机触发 `p95_frame_ms > 22.2`（先降级关闭字节码动画回退纯文本 AST）或 `host_api_blocked == true` 时，自动执行 `pivot_to(polar_rest+sprint_3wave+offline_token_gate+b_polar+b_sub)`。

### [EVIDENCE]
- **LemonSqueezy 停服死线**：`2026-11-16` 停新注册，`2027-03-31` 停服不延期；迁 Stripe Managed Payments 后仅支持 37 地且无原生卡密/文件交付 (`version: 2026-11-16`, [https://docs.lemonsqueezy.com/migration](https://docs.lemonsqueezy.com/migration))。
- **Polar 费率、限流与 SDK 冲突**：Starter `0` 月费，`5% + \$0.50`/笔，另收非美卡 `+1.5%`、争议费 `\$15`、提现 `\$2/月 + 0.25% + \$0.25`（汇损 `0.25%–1%`）；生产限流 `500 req/min`，免鉴权核销限 `3 req/s`（超限返 `429` + `Retry-After`）；无中国大陆个人提现 (`version: 2026-05-27` / `2026-10`, [https://polar.sh/docs/merchant-of-record/fees](https://polar.sh/docs/merchant-of-record/fees), [https://polar.sh/docs/merchant-of-record/supported-countries](https://polar.sh/docs/merchant-of-record/supported-countries))。`@polar-sh/sdk@1.6.0` 需 `Node>=24` (`version: 2026-10`, [https://polar.sh/docs/integrate/sdk/typescript](https://polar.sh/docs/integrate/sdk/typescript))。
- **Paddle 费率与封禁暗槛**：`5% + \$0.50`/笔，月结 `\$100` 起付（SWIFT `\$15`），拒付及预警均不可退扣 `\$20`；支持个人 Sumsub `1–3` 工作日 KYC；限流 `240 req/min`，超限返 `429` 并封 IP `60s` (`version: 2026-12`, [https://developer.paddle.com/api-reference/about/rate-limiting/](https://developer.paddle.com/api-reference/about/rate-limiting/), [https://www.paddle.com/help/manage/risk-prevention/understanding-chargebacks-with-paddle](https://www.paddle.com/help/manage/risk-prevention/understanding-chargebacks-with-paddle))。
- **面包多账期与费率**：个人免执照，普通结算 `7天` 账期；平台提现扣 `6%`，面包多 Pay 为 `2% + ¥0.1` (`version: 2025.07` / `2026.12`, [https://p.mbd.pub/](https://p.mbd.pub/), [https://mbd.pub/o/bread/aZmbmZw=](https://mbd.pub/o/bread/aZmbmZw=))。
- **端侧与免费云硬墙**：原生 WebCrypto+IDB+Canvas 增量 `+0MB` (`version: 22.15.32`, [https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/verify](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/verify))；iOS Safari 总 Canvas 显存硬顶 `384MB`（旧机 `256–288MB`，`version: WebKit-195325`, [https://bugs.webkit.org/show_bug.cgi?id=195325](https://bugs.webkit.org/show_bug.cgi?id=195325)）；Safari `7天` 无交互清空非持久 IDB (`version: 2026-01`, [https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria))；Cloudflare KV 免费写限 `1000/日`，D1 限 `10万行写/日` 且 `2026-09-01` 起超限直接硬报错 (`version: 2026-09-01`, [https://developers.cloudflare.com/d1/platform/pricing/](https://developers.cloudflare.com/d1/platform/pricing/))。
- **待实测项**：端侧 Ed25519 验签耗时（预估 `<2ms [待实测]`）、Polar RTT（`~180ms [待实测]`）、408 字节码与海报导出 P95 `[待实测]`、自然流裂变转化率 `[待实测]`。

### [VERBATIM]
```ts
// 1. 零依赖离线卡密验签 (Browser WebCrypto / Node 22.15.32)
export async function verifyPassKey(pubRaw: Uint8Array, data: Uint8Array, sig: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', pubRaw, { name: 'Ed25519' }, false, ['verify']);
  return crypto.subtle.verify('Ed25519', key, sig, data);
}
// 2. Polar Public REST 锁版核销 (POST https://api.polar.sh/v1/customer-portal/license-keys/validate)
// Headers: { "Content-Type": "application/json", "Polar-Version": "2026-10" }
type PolarValidateReq = { key: string; organization_id: string; benefit_id?: string; increment_usage?: number };
type PolarValidateRes = { id: string; status: 'granted'; benefit_id: string; usage: number; expires_at: string | null };
// 3. 确定性双账本快照与纯文本回放契约 + Playwright 1.53.2 显存回收/压测
export interface StateSnapshot {
  schemaVer: 1 | 2; wave: 'finals_26' | 'kaoyan_28' | 'intl_27'; maxSeenTs: number;
  entitlements: Record<string, { redeemId: string; expiresAt: number; graceDays: 7 }>;
  ledger48h: Array<{ id: string; dueAt: number; astHash: string; passed: boolean }>;
}
export declare function replayDeterministic(base: StateSnapshot, ops: ReadonlyArray<{ seq: number; opId: string; kind: 'REDEEM' | 'SHARE_UNLOCK' | 'LEDGER_COMMIT' }>): StateSnapshot;
// 海报导出后立即释放 iOS 显存: gl.getExtension('WEBGL_lose_context')?.loseContext(); canvas.width = canvas.height = 1;
```
活跃参考仓：`polarsource/polar`（Apache-2.0，对齐 `2026-10` REST Schema）、`panva/jose@6.2.10`（MIT，跨端 JWS 备选）、`PaddleHQ/paddle-node-sdk@3.13.0`（Apache-2.0，兼容 `Node>=20`）。

### 4) Top-3 真机踩坑与零成本绕法
1. **Polar 验签 404 误清本地账本与 `3 req/s` 峰值限流**：Polar 缺离线证书（`#3459`），大小写偏差（`#13517`）或旧版 `Polar-Version: 2026-04` 过期（`#471`）均返 `404` 致客户端误判吊销清库。**绕法**：输入强制 `.trim().toUpperCase()` 并锁死 `2026-10` 头；仅在明确返回业务撤权状态时降级，遇网络异常/`404`/`429`（按 `Retry-After` 退避）一律保留 `offline_grace=7d` 本地许可。
2. **iOS Safari 海报重绘 384MB 显存崩溃与 7 天清库**：连续生成裂变海报超 `384MB` 致 `getContext` 返 `null`（`WebKit-195325`），且 7 天未交互自动驱逐 IDB。**绕法**：`toBlob` 后立刻调 `loseContext()` 并置 `1x1` 释放显存；首屏调 `navigator.storage?.persist()`，并将「卡密+48h账本增量串」编码进闯关海报底部二维码，被清库或换机时扫码 0 成本秒恢复。
3. **系统时钟回拨破解 48h 变式/效期与云 KV/D1 撞墙**：改

> _[Cross-Review Degraded: r1-neon: FAST_PROTOCOL_MISMATCH: StreamGenerate returned no content frame (10451 bytes) [rpcErrors=[4]; sample=177 | [["wrb.fr",null,"[null,[\"c_2a6e9a49d50ea93a\",\"r_47349c382ba39523\"],{\"18\":\"r_47349c382ba39523\",\"21\":[\"qPvBVmF2K4IiF68YGJr2IA9e6fiO_UOjP9poVKd18fE\"],\"44\":true}]"]].]_
