"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConfigCenterService = exports.CONFIG_CATEGORIES = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const rounding_1 = require("../../common/rounding");
const stock_cost_1 = require("../../common/stock-cost");
const cors_allow_1 = require("../../common/cors-allow");
const SW = (key, label, def, remark) => ({ key, label, type: 'switch', def, remark });
const NUM = (key, label, def, opt = {}) => ({ key, label, type: 'number', def, ...opt });
const TXT = (key, label, def, remark) => ({ key, label, type: 'text', def, remark });
const SEL = (key, label, def, options, remark) => ({ key, label, type: 'select', def, options, remark });
const CHECKS = (key, label, def, options, remark) => ({ key, label, type: 'checks', def, options, remark });
exports.CONFIG_CATEGORIES = [
    {
        key: 'archive',
        name: '档案设置',
        tabs: [
            {
                key: 'base',
                name: '基础设置',
                sections: [
                    {
                        name: '基础校验',
                        items: [
                            SW('productNameDuplicate', '商品名称允许重复', true, '关闭后保存商品时按名称查重'),
                            SW('productBarcodeDuplicate', '条码允许重复', true, '商品唯一性由商品编码保证，国际条码允许重复'),
                        ],
                    },
                    {
                        name: '必填规则',
                        note: '勾选后，新增/编辑商品保存时由后端强制校验',
                        items: [
                            SW('productBarcodeRequired', '条码必须录入', false),
                            SW('productCategoryRequired', '商品类别必填', false),
                            SW('productLeafCategoryRequired', '必须选择末级类别', false),
                            SW('productBrandRequired', '品牌必填', false),
                            SW('productUnitRequired', '单位必填', false),
                        ],
                    },
                    {
                        name: '类别与价格',
                        items: [
                            NUM('productCategoryMaxLevel', '商品类别最大级数', 3, { min: 2, max: 5, unit: '级' }),
                            SW('productCategoryNameDuplicate', '同级类别名称允许重复', false),
                            SW('productPriceGeCost', '零售价不得低于进价', false),
                            SW('priceChangeSyncArchive', '调价审核后同步更新商品档案价', false, '关闭（默认）：调价只写单据勾选门店的门店价，商品档案价不动。开启：审核调价单时把新价同时写进商品档案，所有没单独设门店价的店一起按新价卖'),
                            CHECKS('priceChangeSyncKinds', '同步到档案价的调价标识', 'retail', [
                                { label: '档案零售价', value: 'retail' },
                                { label: '档案会员价', value: 'member' },
                                { label: '档案进价', value: 'cost' },
                                { label: '档案最低售价', value: 'min' },
                            ], '只对勾选的标识生效；没勾的标识审核后仍然只写门店价。上一项关闭时这里不生效'),
                            SEL('productDefaultStatus', '新增商品默认状态', 1, [
                                { label: '新品', value: 1 }, { label: '正常', value: 2 }, { label: '停购', value: 3 },
                                { label: '停售', value: 4 }, { label: '淘汰', value: 5 },
                            ]),
                            SEL('productStatusConfirmMode', '商品状态待确认处理', 'manual', [
                                { label: '人工确认', value: 'manual' }, { label: '自动处理', value: 'auto' },
                            ]),
                        ],
                    },
                    {
                        name: '库存规则',
                        items: [
                            SW('productAllowNegativeStock', '允许负库存销售', true, '关闭后库存不足直接拦截销售，不再允许卖出负数'),
                            SEL('productStockCostMode', '库存成本口径', 'follow', stock_cost_1.STOCK_COST_MODE_OPTIONS, '收银台商品成本、扫码成本与「低于成本价」拦截统一按这里取数。默认跟随后台成本核算口径（初始化设置里选的批次核算/移动加权）；也可以单独指定：加权平均＝本店各仓仍有结余的数量按成本加权，批次成本＝本店仍有结余的最早入库批次成本（先入先出）。选批次成本但商品没有批次结存时，按商品档案成本兜底。后台报表毛利不按这里算，一直按出库批次快照'),
                        ],
                    },
                ],
            },
        ],
        links: [
            { name: '商品类别', page: 'categories', perm: 'product:category', desc: '三级类别树' },
            { name: '商品品牌', page: 'brands', perm: 'product:brand' },
            { name: '商品单位', page: 'units', perm: 'product:unit' },
            { name: '商品状态设置', page: 'productStatusSetting', perm: 'product:setting', desc: '临期/缺货等自动状态规则' },
        ],
    },
    {
        key: 'fresh',
        name: '生鲜设置',
        tabs: [
            {
                key: 'scale',
                name: '称重与电子秤',
                sections: [
                    {
                        name: '生鲜码',
                        items: [
                            SW('productFreshBarcodeAuto', '生鲜商品自动生成 5 位码', true, '按 00001 起发号，作为电子秤 PLU 码；关闭后需手工录入'),
                        ],
                    },
                    {
                        name: '电子秤条码',
                        note: '13 位与 18 位规则各自独立，可同时生效；前缀必须与秤上设置一致',
                        items: [
                            SEL('productScaleBarcodeRule', '13 位称重条码规则', '13_weight', [
                                { label: '13 位 重量码', value: '13_weight' }, { label: '13 位 金额码', value: '13_amount' },
                            ]),
                            SEL('productScale18Rule', '18 位称重条码规则', '18_amount_weight', [
                                { label: '18 位 金额+重量（正）', value: '18_amount_weight' },
                                { label: '18 位 重量+金额（反）', value: '18_weight_amount' },
                            ]),
                            SEL('productScaleBarcodePrefix', '店内码前缀', '22', [20, 21, 22, 23, 24, 25, 26, 27, 28, 29].map((n) => ({ label: String(n), value: String(n) })), 'GB/T 18283 规定 20~29，必须与电子秤两位前缀一致'),
                            SEL('productScaleWeightUnit', '秤上重量单位', 'kg', [
                                { label: 'kg（千克）', value: 'kg' }, { label: '500g（半公斤）', value: '500g' },
                                { label: '100g', value: '100g' }, { label: '50g', value: '50g' },
                                { label: '10g', value: '10g' }, { label: 'g（克）', value: 'g' },
                            ], '选错会导致重量差成倍数'),
                            SW('productScaleBarcodeCheck', '校验秤码校验位', false, '开启后扫描时会校验最后一位校验码'),
                        ],
                    },
                ],
            },
        ],
        links: [
            { name: '商品档案', page: 'products', perm: 'product:list', desc: '维护生鲜商品的 5 位码' },
        ],
    },
    {
        key: 'member',
        name: '会员设置',
        tabs: [
            {
                key: 'base',
                name: '基础设置',
                sections: [
                    {
                        name: '会员档案',
                        items: [
                            CHECKS('member_required_fields', '会员必填字段', 'name,phone', [
                                { label: '姓名', value: 'name' }, { label: '手机号', value: 'phone' }, { label: '身份证号', value: 'idcard' },
                            ], '勾选的字段在新增/编辑会员时必填，保存和后端接口都会校验'),
                            SW('member_card_no_auto', '卡号留空自动生成', true, '按门店码 + 流水生成 12 位数字卡号'),
                            NUM('member_default_category_id', '新增会员默认类别 ID', 0, { min: 0, unit: '0 表示不预选' }),
                        ],
                    },
                ],
            },
            {
                key: 'points',
                name: '积分与次卡',
                sections: [
                    {
                        name: '积分规则',
                        items: [
                            NUM('points_earn_rate', '消费积分比例', 1, { min: 0, step: 0.1, unit: '每 1 元得几分' }),
                            NUM('points_deduct_rate', '积分抵扣比例', 0.01, { min: 0, step: 0.01, unit: '1 积分抵多少元' }),
                        ],
                    },
                    {
                        name: '次卡规则',
                        items: [
                            SEL('timescard.revenue_mode', '次卡收入口径', 'sale', [
                                { label: '售卡当期确认', value: 'sale' }, { label: '核销时确认', value: 'verify' },
                            ]),
                            NUM('timescard.refund_fee_rate', '次卡退款手续费', 0, { min: 0, max: 100, step: 0.1, unit: '%' }),
                            NUM('timescard.expire_void_days', '过期后自动作废', 0, { min: 0, unit: '天，0 = 不作废' }),
                            NUM('timescard.alert_days', '到期前提醒', 7, { min: 0, unit: '天' }),
                            SW('timescard.points_enabled', '次卡核销计积分', false),
                            SW('timescard.upgrade_enabled', '次卡核销参与会员升级', false),
                            SW('timescard.need_staff', '核销必选技师', false),
                        ],
                    },
                ],
            },
        ],
        links: [
            { name: '会员档案', page: 'members', perm: 'member:list' },
            { name: '会员类别', page: 'memberCategories', perm: 'member:category', desc: '积分/储值/折扣规则' },
            { name: '积分规则', page: 'points', perm: 'member:points', desc: '兑换与抵扣明细规则' },
            { name: '次卡模板', page: 'timesCardTemplates', perm: 'member:timescard:template' },
        ],
    },
    {
        key: 'retail',
        name: '零售设置',
        tabs: [
            {
                key: 'pos',
                name: '收银与结算',
                sections: [
                    {
                        name: '结算与抹零',
                        items: [
                            SW('auto_rounding', '自动抹零', false, '开启后收银结算按下面的方式自动处理角分，不开就完全按收银员手工抹零'),
                            SEL('rounding_mode', '抹零方式', 0, rounding_1.ROUNDING_MODE_OPTIONS, '四舍五入的「入」会让应收多出几分（进位），单据上记作负数抹零'),
                            NUM('rounding_free_yuan', '零头阈值-元', 0, { min: 0, max: 99, step: 1, unit: '元', remark: '仅「零头不足设定金额舍去」生效：零头小于 元+角+分 才舍去' }),
                            NUM('rounding_free_jiao', '零头阈值-角', 5, { min: 0, max: 9, step: 1, unit: '角' }),
                            NUM('rounding_free_fen', '零头阈值-分', 0, { min: 0, max: 9, step: 1, unit: '分' }),
                            CHECKS('rounding_apply_methods', '参与抹零的付款方式', 'cash', rounding_1.ROUNDING_METHOD_OPTIONS, '只有勾选的付款方式才按抹零规则取整；微信/支付宝/储值/券默认不取整，按实际应付实收'),
                        ],
                    },
                    {
                        name: '小票与支付',
                        items: [
                            SW('auto_print_receipt', '支付后自动打印小票', true),
                            SW('pay_as_member', '支付即会员', false, '收银时手机号自动注册为会员'),
                            SW('offline_pos_enabled', '允许离线收银', true, '断网时收银台可继续开单，联网后回传'),
                        ],
                    },
                    {
                        name: '支付通道与单号',
                        items: [
                            TXT('payment_channels', '启用的支付通道', 'wechat,alipay,cash,card,balance', '逗号分隔：wechat,alipay,cash,card,balance,giantpay'),
                            TXT('order_no_prefix', '销售单号前缀', 'XS', '仅用于旧单号格式；手机端与新版收银为 21 位纯数字单号'),
                        ],
                    },
                ],
            },
        ],
        links: [
            { name: '付款方式', page: 'paymentMethods', perm: 'payment:method', desc: '现金/微信/支付宝等收款方式' },
            { name: '前台收银小票', page: 'receiptTemplates', perm: 'receipt:template', desc: '顾客拿到的那张小票：58mm / 80mm 版式、二维码、收银台同步生效' },
            { name: '单据打印模板', page: 'printTemplates', perm: 'system:config', desc: '采购入库单 / 退货单的 A4 版式，不是收银小票' },
            { name: 'POS 管理', page: 'posManagement', perm: 'pos:manage', desc: '各门店收银台登录与设备' },
        ],
    },
    {
        key: 'system',
        name: '系统设置',
        tabs: [
            {
                key: 'base',
                name: '基础设置',
                sections: [
                    {
                        name: '全局参数',
                        items: [
                            SEL('currency', '币种', 'CNY', [
                                { label: '人民币 CNY', value: 'CNY' },
                            ]),
                            TXT('merchant_name', '商户名称', '', '你自己店里的名字，显示在小票抬头和页面标题；留空则标题只显示软件品牌。改完保存立即生效，不用重启'),
                            NUM('idle_logout_min', '无操作自动退出', 10, {
                                min: 0, max: 120, unit: '分钟',
                                remark: '后台网页登录后，连续超过这么多分钟没动鼠标键盘就自动退出，要求重新登录；0 = 关闭。只对后台网页生效，收银台窗口不自动退出',
                            }),
                            TXT('login_notice_title', '登录页公告标题', '', '登录页右侧公告卡的标题，如「元旦快乐 · 2027 新年致辞」；留空则整块公告不显示'),
                            TXT('login_notice_text', '登录页公告正文', '', '公告正文，450 字以内；分段用空行隔开，登录页会一段一段显示'),
                            TXT('login_notice_sign', '登录页公告落款', '', '公告右下角落款，如「米粒零售团队　2027 年 1 月 1 日」；留空则不显示落款'),
                        ],
                    },
                    {
                        name: '账号与日志',
                        note: '用户、角色权限、操作日志在「用户管理」；收银/进销存/报表操作记录在「日志中心」，点下方入口直接进入',
                        items: [],
                    },
                ],
            },
            {
                key: 'security',
                name: '访问与安全',
                sections: [
                    {
                        name: '访问来源白名单（CORS）',
                        note: '浏览器跨域调用后台接口时校验的来源地址，保存后立即生效，不用重启也不用发版。' +
                            '留空 = 使用内置默认（本机 + 两台服务器 IP）。每行一个，支持通配：http://1.2.3.4:* 任意端口、https://*.example.com 任意子域。' +
                            '收银台（Windows/安卓）直连不发 Origin，不受这里影响。',
                        items: [
                            TXT('corsOrigins', '允许的来源', '', '多行或逗号分隔。保存时会拦下「不含当前访问地址」的名单，避免把自己锁在门外'),
                        ],
                    },
                    {
                        name: '账号安全',
                        note: '老库里以明文保存的登录密码，用「用户管理 → 账号安全体检」一键升级成加密存储，密码本身不变，用户无感',
                        items: [],
                    },
                ],
            },
            {
                key: 'code',
                name: '编码规则',
                sections: [],
            },
        ],
        links: [
            { name: '初始化设置', page: 'initSetting', perm: 'system:init', desc: '商品/供应商/客户/会员编码规则，锁定后不可改' },
            { name: '用户管理', page: 'users', perm: 'system:user', desc: '账号、角色权限、操作日志' },
            { name: '日志中心', page: 'logCenter', perm: 'system:log', desc: '登录、收银、进销存、报表操作日志' },
            { name: '前台收银小票', page: 'receiptTemplates', perm: 'receipt:template', desc: '顾客拿到的那张小票：版式、二维码、收银台同步生效' },
            { name: '单据打印模板', page: 'printTemplates', perm: 'system:config', desc: '采购入库单 / 退货单的 A4 版式，不是收银小票' },
        ],
    },
];
const ALL_ITEMS = (() => {
    const map = new Map();
    exports.CONFIG_CATEGORIES.forEach((c) => c.tabs.forEach((t) => t.sections.forEach((s) => s.items.forEach((i) => map.set(i.key, i)))));
    return map;
})();
let ConfigCenterService = class ConfigCenterService {
    db;
    constructor(db) {
        this.db = db;
    }
    async describe() {
        const rows = await this.db.query('SELECT config_key,config_value FROM sys_config WHERE store_id=0');
        const map = new Map(rows.map((r) => [r.config_key, r.config_value]));
        const legacyName = map.get('system_name');
        if (!map.get('merchant_name') && legacyName)
            map.set('merchant_name', legacyName);
        const cats = exports.CONFIG_CATEGORIES.map((c) => ({
            key: c.key,
            name: c.name,
            links: c.links || [],
            tabs: c.tabs.map((t) => ({
                key: t.key,
                name: t.name,
                sections: t.sections.map((s) => ({
                    name: s.name,
                    note: s.note || '',
                    items: s.items.map((i) => {
                        const raw = map.get(i.key);
                        return { ...i, value: raw === undefined || raw === null ? i.def : this.parse(raw, i) };
                    }),
                })),
            })),
        }));
        return { categories: cats };
    }
    async save(body, reqOrigin) {
        const items = (body && body.items) || {};
        const keys = Object.keys(items);
        if (!keys.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有需要保存的设置项');
        if (keys.includes('corsOrigins')) {
            const next = (0, cors_allow_1.parseOrigins)(items.corsOrigins);
            if (next.length && reqOrigin && !(0, cors_allow_1.matchOrigin)(reqOrigin, next)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `新名单里没有当前访问地址 ${reqOrigin}，保存后你会进不来，已拦下。请把它加进去再保存`);
            }
        }
        for (const key of keys) {
            const d = ALL_ITEMS.get(key);
            if (!d)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `未知设置项：${key}`);
            let v = items[key];
            if (d.type === 'switch') {
                v = v === true || v === 'true' || v === 1 || v === '1';
            }
            else if (d.type === 'number') {
                v = Number(v);
                if (!Number.isFinite(v))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${d.label}必须是数字`);
                if ((d.min != null && v < d.min) || (d.max != null && v > d.max)) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${d.label}取值超出范围`);
                }
            }
            else if (d.type === 'select') {
                const hit = d.options?.find((o) => String(o.value) === String(v));
                if (!hit)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${d.label}取值不合法`);
                v = hit.value;
            }
            else if (d.type === 'checks') {
                const arr = Array.isArray(v) ? v : String(v || '').split(',');
                const allow = (d.options || []).map((o) => String(o.value));
                const picked = [];
                arr.forEach((x) => {
                    const s = String(x).trim();
                    if (!s)
                        return;
                    if (!allow.includes(s))
                        throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${d.label}包含未知选项：${s}`);
                    if (!picked.includes(s))
                        picked.push(s);
                });
                v = picked.join(',');
            }
            else {
                v = v === undefined || v === null ? '' : String(v).trim();
                if (v.length > 480)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `${d.label}内容过长`);
            }
            await this.db.execute(`INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value), remark=VALUES(remark)`, [d.key, String(v), d.label]);
        }
        if (keys.includes('corsOrigins'))
            (0, cors_allow_1.markCorsDirty)();
        return this.describe();
    }
    parse(raw, d) {
        if (d.type === 'switch')
            return String(raw) === 'true' || String(raw) === '1';
        if (d.type === 'number') {
            const n = Number(raw);
            return Number.isFinite(n) ? n : d.def;
        }
        if (d.type === 'select') {
            const hit = d.options?.find((o) => String(o.value) === String(raw));
            return hit ? hit.value : raw;
        }
        if (d.type === 'checks') {
            return String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
        }
        return raw;
    }
};
exports.ConfigCenterService = ConfigCenterService;
exports.ConfigCenterService = ConfigCenterService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ConfigCenterService);
//# sourceMappingURL=config-center.service.js.map