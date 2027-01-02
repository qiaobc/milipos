"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODE_NAME = exports.PROMOTION_MODES = void 0;
exports.findScheme = findScheme;
const SCOPE_ALL = ['all', 'category', 'brand', 'item'];
exports.PROMOTION_MODES = [
    {
        code: 'special',
        name: '特价',
        schemes: [
            {
                code: 'item_special', name: '指定商品特价', scopes: [], needItems: true,
                desc: '在某一特定时期，指定的单品做特价。如：XXX商品原价10元，1月1日到1月3日特价8元销售。',
                fields: [],
            },
            {
                code: 'qty_special', name: '满一定件数后特价', scopes: [], needItems: true,
                desc: '在某一特定时期，指定的单品购买一定数量时按特价销售。如：XXX商品原价10元，1月1日到1月3日购买3件及以上数量时按7元特价销售。',
                fields: [{ key: 'threshold_qty', label: '满件数', type: 'qty', unit: '件' }],
            },
            {
                code: 'combo_special', name: '组合特价', scopes: [], needItems: true,
                desc: '在某一特定时期，同时购买两个以上的指定商品时，可以享受特价。如：A商品原价10元，B商品原价12元，如果同一单里购买了这两个商品，那么A商品将以8元，B商品将以8元的价格销售。',
                fields: [],
            },
            {
                code: 'multiple_special', name: '逢倍数特价', scopes: [], needItems: true,
                desc: '在某一特定时期，顾客购买指定商品达到指定倍数的那个商品可以享受特价。如：A商品原价10元，设置倍数为2倍，如果同一单里购买了2个A商品，那么第二个A商品将以8元的价格销售。',
                fields: [{ key: 'multiple', label: '倍数', type: 'int', unit: '倍' }],
            },
        ],
    },
    {
        code: 'discount',
        name: '折扣',
        schemes: [
            {
                code: 'item_discount', name: '指定折扣', scopes: ['category', 'brand', 'item'], needItems: true,
                desc: '在某一特定时期，指定的品牌打折。如：1月1日到1月3日XXX品牌商品打7折销售。',
                fields: [{ key: 'discount_rate', label: '折扣', type: 'percent', hint: '70 = 7 折' }],
            },
            {
                code: 'qty_discount', name: '满一定件数后折扣', scopes: ['category', 'brand', 'item'], needItems: true,
                desc: '在某一特定时期，全场买指定的单品达到一定数量时打折。如：1月1日到1月3日XXX商品购买3件及以上打6折销售。',
                fields: [
                    { key: 'threshold_qty', label: '满件数', type: 'qty', unit: '件' },
                    { key: 'discount_rate', label: '折扣', type: 'percent', hint: '60 = 6 折' },
                ],
            },
            {
                code: 'order_amount_discount', name: '单笔满金额折扣', scopes: ['all', 'category', 'brand'], needItems: false,
                desc: '在某一特定时期，消费满足了一定金额时，给本笔销售打折。如：1月1日到1月3日消费满500元及以上时，本单打8折销售。',
                fields: [
                    { key: 'threshold_amount', label: '满金额', type: 'money', unit: '元' },
                    { key: 'discount_rate', label: '折扣', type: 'percent', hint: '80 = 8 折' },
                ],
            },
            {
                code: 'supplier_discount', name: '按主供应商折扣', scopes: [], needItems: false,
                desc: '在某一特定时期，指定主供应商下的所有商品打折。如：1月1日到1月3日属于供应商A、供应商B、供应商C、供应商D下的所有商品打5折。',
                fields: [{ key: 'discount_rate', label: '折扣', type: 'percent', hint: '50 = 5 折' }],
            },
        ],
    },
    {
        code: 'cutoff',
        name: '减现',
        schemes: [
            {
                code: 'order_amount_cutoff', name: '单笔满金额减现', scopes: SCOPE_ALL, needItems: false,
                desc: '在某一特定时期，单笔消费中，满足了一定金额时，可以减现。如：消费满500元，减50元，付款时自动减现，只需要付450元。',
                fields: [
                    { key: 'threshold_amount', label: '满金额', type: 'money', unit: '元' },
                    { key: 'reduce_amount', label: '减现', type: 'money', unit: '元' },
                ],
            },
            {
                code: 'order_qty_cutoff', name: '单笔满件数减现', scopes: SCOPE_ALL, needItems: false,
                desc: '在某一特定时期，单笔消费中，满足一定件数时，可以减现。如：消费满5件，减50元，付款时自动减现。',
                fields: [
                    { key: 'threshold_qty', label: '满件数', type: 'qty', unit: '件' },
                    { key: 'reduce_amount', label: '减现', type: 'money', unit: '元' },
                ],
            },
        ],
    },
    {
        code: 'gift',
        name: '赠送',
        schemes: [
            {
                code: 'order_amount_gift', name: '单笔满金额赠送', scopes: ['all', 'category', 'item'], needItems: false,
                desc: '在某一特定时期，单笔消费中，全场商品满足了一定金额时，赠送礼品。如：单笔消费满500元送a、b礼品一个或多个。',
                fields: [
                    { key: 'threshold_amount', label: '满金额', type: 'money', unit: '元' },
                    { key: 'gift_desc', label: '赠品', type: 'text', hint: '赠品名称，多个用顿号隔开' },
                    { key: 'gift_qty', label: '赠送件数', type: 'int', unit: '件' },
                ],
            },
            {
                code: 'brand_gift', name: '买指定品牌赠送', scopes: ['category', 'brand', 'item'], needItems: true,
                desc: '在某一特定时期，购买指定品牌下商品时，赠送礼品。如：购买AA品牌下的商品，送a、b礼品一个或多个。',
                fields: [
                    { key: 'gift_desc', label: '赠品', type: 'text', hint: '赠品名称，多个用顿号隔开' },
                    { key: 'gift_qty', label: '赠送件数', type: 'int', unit: '件' },
                ],
            },
            {
                code: 'cheapest_gift', name: '最低价赠送(买N送M)', scopes: ['all', 'category', 'item'], needItems: true,
                desc: '在某一特定时期，购买N件商品。其中最低价的M件商品赠送，如买5送2，赠送最低价的那2件商品。',
                fields: [
                    { key: 'threshold_qty', label: '买 N 件', type: 'qty', unit: '件' },
                    { key: 'gift_qty', label: '送 M 件', type: 'int', unit: '件' },
                ],
            },
        ],
    },
    {
        code: 'exchange',
        name: '换购',
        schemes: [
            {
                code: 'order_amount_exchange', name: '单笔满金额换购', scopes: ['all', 'category'], needItems: false,
                desc: '在某一特定时期，单笔消费满足一定金额后，可以加钱换购另一商品。如：单笔消费满500元，加10元可换购XXX商品。',
                fields: [
                    { key: 'threshold_amount', label: '满金额', type: 'money', unit: '元' },
                    { key: 'exchange_price', label: '换购价', type: 'money', unit: '元' },
                    { key: 'exchange_desc', label: '换购商品', type: 'text', hint: '换购商品名称' },
                ],
            },
            {
                code: 'brand_exchange', name: '买指定品牌换购', scopes: ['category', 'brand', 'item'], needItems: true,
                desc: '在某一特定时期，购买指定品牌商品后，可以加钱换购另一商品。如：购买了A品牌下的商品，加10元可换购XXX商品。',
                fields: [
                    { key: 'exchange_price', label: '换购价', type: 'money', unit: '元' },
                    { key: 'exchange_desc', label: '换购商品', type: 'text', hint: '换购商品名称' },
                ],
            },
        ],
    },
    {
        code: 'coupon',
        name: '赠券',
        schemes: [
            {
                code: 'order_qty_coupon', name: '单笔满件数赠券', scopes: SCOPE_ALL, needItems: false,
                desc: '在某一特定时期，单笔消费满足一定件数后，可以获得赠券。如：在10月1号到10月7号商品购买3件以上赠礼券。',
                fields: [
                    { key: 'threshold_qty', label: '满件数', type: 'qty', unit: '件' },
                    { key: 'coupon_desc', label: '赠券', type: 'text', hint: '券名/券面额' },
                ],
            },
            {
                code: 'order_amount_coupon', name: '单笔满金额赠券', scopes: SCOPE_ALL, needItems: false,
                desc: '在某一特定时期，单笔消费满足一定金额后，可以获得赠券。如：在10月1号到10月7号商品购买300元以上赠礼券。',
                fields: [
                    { key: 'threshold_amount', label: '满金额', type: 'money', unit: '元' },
                    { key: 'coupon_desc', label: '赠券', type: 'text', hint: '券名/券面额' },
                ],
            },
        ],
    },
    {
        code: 'merge',
        name: '融合',
        schemes: [
            {
                code: 'merge_promotion', name: '抓堆促销', scopes: [], needItems: true,
                desc: '指定的金额，在指定商品中任选N件。如：指定商品100元3件。',
                fields: [
                    { key: 'threshold_amount', label: '指定金额', type: 'money', unit: '元' },
                    { key: 'threshold_qty', label: '任选件数', type: 'qty', unit: '件' },
                ],
            },
        ],
    },
];
exports.MODE_NAME = Object.fromEntries(exports.PROMOTION_MODES.map((m) => [m.code, m.name]));
function findScheme(schemeCode) {
    for (const mode of exports.PROMOTION_MODES) {
        const scheme = mode.schemes.find((s) => s.code === schemeCode);
        if (scheme)
            return { mode, scheme };
    }
    return null;
}
//# sourceMappingURL=promotion.defs.js.map