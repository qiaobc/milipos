/**
 * 收银员权限清单（2.23b）
 * 按功能分成 5 组，逐项对应收银端按钮；不勾（cashier_perms 为 NULL）= 沿用角色权限。
 * key 统一用 pos:* 前缀，直接复用现有 requirePerm / hasPerm 体系：
 * 用户在后台勾了哪些，POS 端就只放行哪些；不勾（cashier_perms 为 NULL）= 沿用角色权限。
 * clientKey 是下发给收银端（Windows 收银台 / 安卓收款机）的按钮键名，没有的项暂不下发。
 */
export interface CashierPermItem {
  key: string;
  label: string;
  clientKey?: string;
}

export interface CashierPermGroup {
  key: string;
  label: string;
  items: CashierPermItem[];
}

export const CASHIER_PERM_GROUPS: CashierPermGroup[] = [
  {
    key: 'trade', label: '交易操作',
    items: [
      { key: 'pos:sell', label: 'POS收银', clientKey: 'sell' },
      { key: 'pos:handover', label: '缴款', clientKey: 'handover_cash' },
      { key: 'pos:refund', label: '退货', clientKey: 'refund' },
      { key: 'pos:exchange', label: '换货', clientKey: 'exchange' },
      { key: 'pos:shift', label: '班结', clientKey: 'shift_report' },
      { key: 'pos:dayclose', label: '日结', clientKey: 'day_close' },
      { key: 'pos:hold', label: '挂单', clientKey: 'hold' },
      { key: 'pos:credit:repay', label: '挂账回款', clientKey: 'credit_repay' },
      { key: 'pos:cashdrawer', label: '开钱箱', clientKey: 'cash_drawer' },
      { key: 'pos:gift', label: '赠送', clientKey: 'gift' },
      { key: 'pos:discount:item', label: '单品折扣', clientKey: 'discount_item' },
      { key: 'pos:discount:order', label: '整单折扣', clientKey: 'discount_order' },
      { key: 'pos:void', label: '整单取消', clientKey: 'void' },
      { key: 'pos:qty', label: '修改商品数量', clientKey: 'qty_change' },
      { key: 'pos:price', label: '修改商品售价', clientKey: 'price_change' },
      { key: 'pos:item:delete', label: '删除商品', clientKey: 'remove_item' },
      { key: 'pos:coupon:void', label: '礼券作废', clientKey: 'coupon_void' },
      { key: 'pos:pickup', label: '提货', clientKey: 'pickup' },
      { key: 'pos:cashbook', label: '门店收支', clientKey: 'cashbook' },
      { key: 'pos:reprint', label: '重打印', clientKey: 'reprint' },
      { key: 'pos:training', label: '练习模式', clientKey: 'training' },
    ],
  },
  {
    key: 'member', label: '会员业务',
    items: [
      { key: 'pos:member:create', label: '入会开卡', clientKey: 'member_create' },
      { key: 'pos:member:recharge', label: '会员充值', clientKey: 'member_recharge' },
      { key: 'pos:member:loss', label: '挂失', clientKey: 'member_loss' },
      { key: 'pos:member:unloss', label: '解挂', clientKey: 'member_unloss' },
      { key: 'pos:member:reissue', label: '换卡', clientKey: 'member_reissue' },
      { key: 'pos:member:refund', label: '退卡', clientKey: 'member_refund' },
      { key: 'pos:member:edit', label: '修改会员资料', clientKey: 'member_edit' },
      { key: 'pos:points:redeem', label: '积分兑换', clientKey: 'points_redeem' },
      { key: 'pos:member:svip', label: '购买超级会员', clientKey: 'member_svip' },
      { key: 'pos:points:to_balance', label: '积分转储值', clientKey: 'points_to_balance' },
      { key: 'pos:points:batch', label: '批量积分转储值', clientKey: 'points_batch' },
      { key: 'pos:points:adjust', label: '积分增减', clientKey: 'points_adjust' },
      { key: 'pos:member:batch', label: '批量开卡', clientKey: 'member_batch' },
      { key: 'pos:ic:switch', label: '切换旧系统IC卡', clientKey: 'ic_switch' },
      { key: 'pos:ic:reset', label: 'IC卡恢复出厂设置', clientKey: 'ic_reset' },
      { key: 'pos:member:change', label: '退零钱', clientKey: 'member_change' },
      { key: 'pos:member:records', label: '会员消费明细', clientKey: 'member_records' },
      { key: 'pos:points:clear', label: '积分清零兑换', clientKey: 'points_clear' },
    ],
  },
  {
    key: 'setting', label: '设置',
    items: [
      { key: 'pos:settings', label: '基础设置', clientKey: 'settings' },
      { key: 'pos:settings:device', label: '外接设备设置', clientKey: 'settings_device' },
      { key: 'pos:settings:print', label: '打印设置', clientKey: 'settings_print' },
      { key: 'pos:settings:hotkey', label: '快捷键设置', clientKey: 'settings_hotkey' },
      { key: 'pos:settings:cashier', label: '收银设置', clientKey: 'settings_cashier' },
      { key: 'pos:settings:pay', label: '付款设置', clientKey: 'settings_pay' },
    ],
  },
  {
    key: 'query', label: '查询业务',
    items: [
      { key: 'pos:query:trade', label: '交易查询', clientKey: 'query_trade' },
      { key: 'pos:stock:view', label: '库存查询', clientKey: 'stock_view' },
      { key: 'pos:query:cashbook', label: '门店收支查询', clientKey: 'query_cashbook' },
      { key: 'pos:query:flow', label: '销售流水', clientKey: 'query_flow' },
      { key: 'pos:report', label: '店长报表', clientKey: 'report' },
      { key: 'pos:query:log', label: '收银日志', clientKey: 'query_log' },
      { key: 'pos:report:goods', label: '商品销售汇总', clientKey: 'report_goods' },
      { key: 'pos:report:cashier', label: '收银员销售汇总', clientKey: 'report_cashier' },
    ],
  },
  {
    key: 'doc', label: '业务单据',
    items: [
      { key: 'pos:doc:require', label: '要货申请单', clientKey: 'doc_require' },
      { key: 'pos:doc:receive', label: '配送收货单', clientKey: 'doc_receive' },
      { key: 'pos:doc:return', label: '配退单', clientKey: 'doc_return' },
      { key: 'pos:doc:price', label: '调价单', clientKey: 'doc_price' },
      { key: 'pos:doc:transfer:apply', label: '调拨申请', clientKey: 'doc_transfer_apply' },
      { key: 'pos:doc:transfer:out', label: '调拨出库单', clientKey: 'doc_transfer_out' },
      { key: 'pos:doc:transfer:in', label: '调拨入库单', clientKey: 'doc_transfer_in' },
      { key: 'pos:doc:move', label: '移仓单', clientKey: 'doc_move' },
      { key: 'pos:doc:loss', label: '报损单', clientKey: 'doc_loss' },
      { key: 'pos:doc:check', label: '盘点录入单', clientKey: 'doc_check' },
      { key: 'pos:doc:check:fast', label: '快速盘点单', clientKey: 'doc_check_fast' },
      { key: 'pos:doc:check:day', label: '日清盘点单', clientKey: 'doc_check_day' },
      { key: 'pos:doc:purchase:in', label: '采购收货', clientKey: 'doc_purchase_in' },
      { key: 'pos:doc:purchase:return', label: '采购退货', clientKey: 'doc_purchase_return' },
      { key: 'pos:doc:sale', label: '销售单', clientKey: 'doc_sale' },
      { key: 'pos:doc:history', label: '历史单据', clientKey: 'doc_history' },
    ],
  },
];

/** 全部合法 key（落库时过滤非法值） */
export const CASHIER_PERM_KEYS: string[] = CASHIER_PERM_GROUPS.reduce<string[]>(
  (acc, g) => acc.concat(g.items.map((i) => i.key)), [],
);

/** 清单内的键集合：只有这些键受「用户级收银员权限」控制，其余 pos:* 基础能力仍看角色 */
export const CASHIER_PERM_KEY_SET = new Set<string>(CASHIER_PERM_KEYS);
