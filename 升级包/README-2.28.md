# 零售系统 2.28 设置中心（统一设置入口）v1.0

把原来散落在「商品设置 / 商品状态设置 / 会员设置 / 付款方式 / 初始化设置 / 打印模板 / POS 管理」里的全局开关，收成一个「设置中心」入口，交互照竞品的设置页做：左侧分类、右侧页签、开关行、顶部搜索、底部保存。无表结构变更，不需要执行 SQL。

## 一、入口与导航变化

- 侧边栏「系统管理」下新增 **设置中心**（超级管理员 / 有 `system:config` 的账号可见）。
- 以下旧入口从菜单收起，不再和设置中心重复出现，页面本身还在、可正常打开：
  - 商品档案 → 商品设置、商品状态设置
  - 档案管理 → 付款方式、POS 管理
  - 会员管理 → 会员设置
  - 系统管理 → 初始化设置、打印模板、基础设置、移动支付设置
- 设置中心每个分类底部有「维护入口」按钮，点一下直达对应页面（商品类别 / 品牌 / 单位 / 商品状态设置 / 会员类别 / 积分规则 / 次卡模板 / 付款方式 / 打印模板 / POS 管理 / 初始化设置 / 用户管理 / 日志中心），都按权限显示。
- 顺手修掉一个旧问题：桌面端二级菜单浮层原来用全量菜单渲染，会把没权限、已收起的项也列出来；现在浮层只列当前账号有权限、且没被收起的项。

## 二、设置中心里的分类（只放后端真的会读的开关）

| 分类 | 页签 | 内容 |
| --- | --- | --- |
| 档案设置 | 基础设置 | 名称/条码重复、五项必填规则、类别最大级数与同级重名、售价≥进价、默认状态、状态待确认处理、允许负库存 |
| 生鲜设置 | 称重与电子秤 | 生鲜自动发 5 位码、13 位与 18 位秤码规则、店内码前缀、秤上重量单位、校验秤码校验位 |
| 会员设置 | 基础设置 / 积分与次卡 | 会员必填字段（勾选 姓名/手机号/身份证号）、卡号自动生成、默认会员类别；积分赚取与抵扣比例；次卡收入口径、退款手续费、过期作废、到期提醒、计积分/参与升级/必选技师 |
| 零售设置 | 收银与结算 | 自动抹零与抹零方式、支付后打印、支付即会员、离线收银、启用支付通道、销售单号前缀 |
| 系统设置 | 基础设置 / 编码规则 | 币种；编码规则带序号与锁，这里给说明和「打开初始化设置」入口 |

## 三、交互细节

- 左上角分类一列，右侧标题栏带「N 项未保存」提示，保存后自动清零。
- 顶部搜索框跨全部分类模糊搜（名称、说明、配置键都参与），结果显示「分类 · 页签｜说明」，点一下跳到对应页签。
- 开关是绿色胶囊样式，数字/文本/下拉按类型渲染，会员必填字段用勾选框，和竞品一致。
- 底部「放弃改动 / 保存设置」固定贴在内容底部；只提交被改过的项，保存后立即生效（后端每次读库，无缓存）。
- 后端做类型与范围校验：未知配置键、非数字、超范围、下拉非法值、勾选项非法值都直接报错，不会写脏数据。

## 四、接口

```
GET  /api/config-center    → { categories:[{key,name,links,tabs:[{key,name,sections:[{name,note,items:[{key,label,type,remark,value,options,...}]}]}]}] }
PUT  /api/config-center    body { items: { config_key: value, ... } }
```

权限：`system:config` / `product:setting` / `member:setting` 任一即可；写入落到 `sys_config`（store_id=0），与旧的商品设置页共用同一批键，两边改都立即互见。

## 五、文件清单

```
backend-nestjs/dist/main.js
backend-nestjs/dist/modules/settings/（config-center.controller.js、config-center.service.js、settings.module.js 等）
backend-nestjs/src/modules/settings/config-center.controller.ts
backend-nestjs/src/modules/settings/config-center.service.ts
backend-nestjs/src/modules/settings/settings.module.ts
backend-nestjs/public/index.html + index.html.gz
backend-nestjs/public/page.tpl.html
backend-nestjs/public/views/settingsCenter.html + .gz
backend-nestjs/public/vendor/app.js + .gz
backend-nestjs/public/vendor/style.css + .gz
README-2.28.md
```

前端版本号已抬到 `?v=20261217v`，覆盖后强制刷新一次即可。

## 六、本机验证记录（54619，admin/123456）

- 接口：GET 返回 5 个分类、39 个设置项；PUT 改 `productCategoryMaxLevel=4`、`member_card_no_auto=false` 后立即回读生效，改回原值。
- 页面：五个分类逐页看过；会员设置页签、系统设置编码规则页签正常；搜索「负库存」只命中 1 项，点击跳到档案设置对应位置。
- 真实保存两次并核对数据库：`productAllowNegativeStock` false → 保存后库里 config_value=false，再改回 true；`member_required_fields` 勾上身份证号 → 库里 `name,phone,idcard`，取消后回到 `name,phone`。
- 菜单：系统管理浮层只剩 设置中心 / 用户管理 / 日志中心；商品档案浮层只剩 商品档案 / 类别 / 品牌 / 单位。
- 旧页面通过设置中心链接打开正常（打印模板已验证）。

## 七、注意

- 设置中心只收「全局开关」；门店、仓库、供应商、商品类别这类需要增删改的档案仍走各自页面，避免把档案维护塞进设置页。
- 商品设置页（旧）仍可用，与设置中心共用 `sys_config`，改哪边都生效。
- 编码规则涉及序号与锁定，不在设置中心直接可改，只能进「初始化设置」。
