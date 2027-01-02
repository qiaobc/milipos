# 零售收银系统 v1.12.9（构建 20261224.21）增量说明

**主题：太米 / 鲸有米 Logo 改本地静态资源 + 会员档案姓名列显示通道徽标**

**发布范围：仅老机 47.104.144.149（新机 47.111.131.234 不含本通道）**

**缓存串：`?v=1.12.9.20261224.21`（全站唯一串，页脚同串）**

---

## 一、Logo 本地化（防断链）

之前太米、鲸有米的 Logo 走的是外部图片地址（`www.taimi100.com` / `gas-img.taimi100.com`），一旦对方换图、限流或断链，后台付款方式列表、通道配置弹窗都会变成破图。

现在两枚 Logo 已下载进站内静态目录，页面只读本机文件：

| 文件 | 尺寸 | 说明 |
|---|---|---|
| `public/img/taimi-logo.png` | 670×182，16.6 KB | 太米官方 Logo（蓝色云纹 + 「太米」） |
| `public/img/jingyoumi-logo.png` | 100×100，6.7 KB | 巨彩·鲸有米圆形徽标 |

影响的显示位置：

1. 会员管理 → 付款方式列表，太米 / 鲸有米两行前面的小图标；
2. 付款方式「通道」配置弹窗里的渠道 Logo；
3. 收银台选择付款方式时读到的渠道 Logo（接口 `/api/taimi/channels` 返回的 `logo` 字段已改为 `/img/taimi-logo.png`、`/img/jingyoumi-logo.png`）。

已核验：整页 HTML 内**不再有任何指向 taimi100.com / jucaishangfu.com 的图片外链**。

## 二、会员档案姓名列：通道徽标

会员列表的「姓名」列后面现在会按会员在两个积分平台的实际开户情况挂徽标：

- 该会员在**太米**有积分账 → 显示太米徽标（悬停提示「太米积分会员」）；
- 该会员在**鲸有米**有积分账 → 显示鲸有米徽标（悬停提示「鲸有米会员」）；
- 两个平台都有 → **并排显示两个**（太米在左、鲸有米在右）；
- 两个都没有 → **不显示任何徽标**（不会出现空占位）。

判定依据（后端 `member.service.ts` 新增 `markTaimiChannels()`，随列表接口一次性判定，不额外加请求）：

1. `taimi_point_log` 里该会员卡有台账记录，且对应付款方式是 TAIMI 或 JINGYOUMI；
2. 或会员的注册来源为「太米积分」/「鲸有米」。

列表接口 `/api/members` 每行新增字段 `taimiChannels`（字符串数组，如 `["TAIMI","JINGYOUMI"]`）。

徽标样式：高 15px、宽度自适应、最宽 62px，与姓名基线对齐，不动列宽、不换行（CSS `.ch-ico`）。

## 三、升级文件清单（覆盖到 `/www/wwwroot/jsh-pos/`）

```
backend-nestjs/dist/modules/taimi/taimi-channels.js
backend-nestjs/dist/modules/member/member.service.js
backend-nestjs/dist/modules/organization/organization.service.js
backend-nestjs/public/index.html
backend-nestjs/public/vendor/style.css
backend-nestjs/public/img/taimi-logo.png        （新增）
backend-nestjs/public/img/jingyoumi-logo.png    （新增）
VERSION.txt                                     （1.12.9，未变）
```

执行要点：

```bash
cd /www/wwwroot/jsh-pos/backend-nestjs/public
chown -R www:www img index.html vendor/style.css
gzip -9 -k -f index.html vendor/style.css
systemctl restart jsh-pos
```

## 四、上线后核验结果（老机实测）

- 服务 `jsh-pos`：active；首页 200；`/img/taimi-logo.png`、`/img/jingyoumi-logo.png` 均 200。
- 页脚版本：`V1.12.9.20261224.21`。
- `/api/members` 返回：`M15092989577`（太米会员9577）→ `["TAIMI","JINGYOUMI"]` 两枚徽标；`张三`、`李四` → `[]` 无徽标。
- `/api/taimi/channels` 两通道 logo 均为站内路径。
- 后台页面截图：会员档案（双徽标）、付款方式（两行本地 Logo）。

## 五、遗留提示（未在本次改动内）

- 会员卡名仍是历史自动建档的「太米会员9577」，可用「编辑」改成真实姓名「乔宝春」；如需系统自动追随外部真名，需要另外排一个改动。
- 该会员的「余额 / 积分」区仍显示「太米同步失败」，是太米侧凭据/网络的问题，与本次 Logo 与徽标改动无关。
