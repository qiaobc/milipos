"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCHEMA_TABLES = void 0;
exports.planSchema = planSchema;
exports.planIsEmpty = planIsEmpty;
exports.describePlan = describePlan;
const FIN_LEDGER = {
    table: 'fin_ledger',
    note: '统一账务流水（销售收款/退款/会员充值/赠送/冲销）',
    createSql: `CREATE TABLE IF NOT EXISTS fin_ledger (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    store_id BIGINT NOT NULL DEFAULT 0,
    biz_type VARCHAR(32) NOT NULL COMMENT '来源类型',
    biz_no VARCHAR(64) NOT NULL COMMENT '业务单号',
    biz_id BIGINT NOT NULL DEFAULT 0,
    line_no INT NOT NULL DEFAULT 1 COMMENT '同一单号下的分录序号',
    account VARCHAR(32) NOT NULL COMMENT '账套账户 CASH/BANK/WECHAT/.../MEMBER_BALANCE',
    direction TINYINT NOT NULL COMMENT '1 流入 2 流出',
    amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    member_id BIGINT NULL,
    channel VARCHAR(30) NOT NULL DEFAULT '',
    period CHAR(7) NOT NULL COMMENT '会计期间 YYYY-MM',
    occurred_at DATETIME NOT NULL,
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1 有效 2 已冲红',
    reverse_id BIGINT NULL COMMENT '冲销它的那条流水id',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    operator_id BIGINT NULL,
    operator_name VARCHAR(64) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_biz_line (biz_type, biz_no, line_no),
    KEY idx_period (period),
    KEY idx_store_time (store_id, occurred_at),
    KEY idx_account (account),
    KEY idx_member (member_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='统一账务流水'`,
};
const FIN_PERIOD = {
    table: 'fin_period',
    note: '会计期间与月结标记',
    createSql: `CREATE TABLE IF NOT EXISTS fin_period (
    period CHAR(7) NOT NULL COMMENT 'YYYY-MM',
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1 打开 2 已月结',
    inflow DECIMAL(16,2) NOT NULL DEFAULT 0.00,
    outflow DECIMAL(16,2) NOT NULL DEFAULT 0.00,
    entry_count INT NOT NULL DEFAULT 0,
    diff_amount DECIMAL(16,2) NOT NULL DEFAULT 0.00 COMMENT '结账时对账差额',
    closed_by VARCHAR(64) NULL,
    closed_at DATETIME NULL,
    reopen_count INT NOT NULL DEFAULT 0,
    note VARCHAR(200) NOT NULL DEFAULT '',
    PRIMARY KEY (period)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会计期间（月结）'`,
};
const FIN_RECONCILE_RUN = {
    table: 'fin_reconcile_run',
    note: '对账结果快照',
    createSql: `CREATE TABLE IF NOT EXISTS fin_reconcile_run (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    period CHAR(7) NOT NULL,
    store_id BIGINT NOT NULL DEFAULT 0 COMMENT '0=全部门店',
    row_count INT NOT NULL DEFAULT 0,
    diff_count INT NOT NULL DEFAULT 0,
    diff_amount DECIMAL(16,2) NOT NULL DEFAULT 0.00,
    detail TEXT NULL COMMENT '差异明细(JSON)',
    operator_id BIGINT NULL,
    operator_name VARCHAR(64) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_period (period)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='对账结果快照'`,
};
const DOC_FLOW_LOG = {
    table: 'doc_flow_log',
    note: '单据流转轨迹（DocFlow）',
    createSql: `CREATE TABLE IF NOT EXISTS doc_flow_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    kind VARCHAR(40) NOT NULL COMMENT '单据类型 key',
    doc_no VARCHAR(64) NOT NULL COMMENT '业务单号',
    doc_id BIGINT NULL,
    action VARCHAR(20) NOT NULL COMMENT '动作 submit/approve/void...',
    from_status VARCHAR(20) NULL COMMENT '源状态（DocFlow 口径）',
    to_status VARCHAR(20) NULL COMMENT '目标状态',
    reason VARCHAR(200) NULL,
    operator_id BIGINT NULL,
    operator_name VARCHAR(64) NULL,
    store_id BIGINT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'legacy' COMMENT 'api=统一入口 legacy=业务模块回写',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_kind_no (kind, doc_no),
    KEY idx_time (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='单据流转轨迹'`,
};
const SYS_CUSTOM_FIELD = {
    table: 'sys_custom_field',
    note: '自定义字段定义（商品/会员的客户自加字段）',
    createSql: `CREATE TABLE IF NOT EXISTS sys_custom_field (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    entity VARCHAR(20) NOT NULL COMMENT '主体 product/member',
    code VARCHAR(40) NOT NULL COMMENT '字段编码（ext_json 的 key）',
    name VARCHAR(60) NOT NULL COMMENT '显示名称',
    field_type VARCHAR(12) NOT NULL DEFAULT 'text' COMMENT 'text/number/date/select/switch',
    options VARCHAR(500) NOT NULL DEFAULT '' COMMENT '下拉选项，逗号分隔',
    required TINYINT NOT NULL DEFAULT 0,
    enabled TINYINT NOT NULL DEFAULT 1,
    show_in_list TINYINT NOT NULL DEFAULT 0 COMMENT '列表展示',
    show_in_print TINYINT NOT NULL DEFAULT 0 COMMENT '打印带出',
    sort_no INT NOT NULL DEFAULT 0,
    default_value VARCHAR(200) NOT NULL DEFAULT '',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    is_deleted TINYINT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_entity_code (entity, code),
    KEY idx_entity_sort (entity, sort_no)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='自定义字段定义'`,
};
const PRODUCT_EXT = {
    table: 'product',
    note: '商品自定义字段值 + 商品列表/搜索索引',
    createSql: '',
    columns: [
        { name: 'ext_json', ddl: `ADD COLUMN ext_json TEXT NULL COMMENT '自定义字段值(JSON)'` },
        { name: 'batch_manage', ddl: `ADD COLUMN batch_manage TINYINT(4) NOT NULL DEFAULT 0 COMMENT '1=按批次管理库存（口径选移动加权时按商品单独开）'` },
    ],
    indexes: [
        { name: 'idx_product_del_id', ddl: 'ADD KEY idx_product_del_id (is_deleted, id)' },
        { name: 'idx_product_del_name', ddl: 'ADD KEY idx_product_del_name (is_deleted, name)' },
        { name: 'idx_product_del_sku', ddl: 'ADD KEY idx_product_del_sku (is_deleted, sku)' },
        { name: 'idx_product_del_barcode', ddl: 'ADD KEY idx_product_del_barcode (is_deleted, barcode)' },
        { name: 'idx_product_del_mnemonic', ddl: 'ADD KEY idx_product_del_mnemonic (is_deleted, mnemonic)' },
        { name: 'ft_product_name', ddl: 'ADD FULLTEXT KEY ft_product_name (name) WITH PARSER ngram', mysqlOnly: true },
        { name: 'idx_product_del_brand', ddl: 'ADD KEY idx_product_del_brand (is_deleted, brand_id)' },
        { name: 'idx_product_del_category', ddl: 'ADD KEY idx_product_del_category (is_deleted, category_id)' },
        { name: 'idx_product_del_name_store', ddl: 'ADD KEY idx_product_del_name_store (is_deleted, name, store_id)' },
        { name: 'idx_product_del_supplier', ddl: 'ADD KEY idx_product_del_supplier (is_deleted, supplier_id)' },
    ],
};
const MEMBER_EXT = {
    table: 'member',
    note: '会员自定义字段值 + 百万级列表/搜索索引',
    createSql: '',
    columns: [
        { name: 'ext_json', ddl: `ADD COLUMN ext_json TEXT NULL COMMENT '自定义字段值(JSON)'` },
        { name: 'phone_rev', ddl: `ADD COLUMN phone_rev VARCHAR(32) GENERATED ALWAYS AS (REVERSE(phone)) STORED COMMENT '手机号倒序(支持按尾号搜索)'` },
        { name: 'birthday_md', ddl: `ADD COLUMN birthday_md CHAR(4) GENERATED ALWAYS AS (DATE_FORMAT(birthday,'%m%d')) VIRTUAL COMMENT '生日月日MMDD(虚拟列，供生日提醒走索引)'` },
    ],
    indexes: [
        { name: 'idx_member_del_id', ddl: 'ADD KEY idx_member_del_id (is_deleted, id)' },
        { name: 'idx_member_del_created', ddl: 'ADD KEY idx_member_del_created (is_deleted, created_at)' },
        { name: 'idx_member_del_name', ddl: 'ADD KEY idx_member_del_name (is_deleted, name)' },
        { name: 'idx_member_phone_rev', ddl: 'ADD KEY idx_member_phone_rev (phone_rev)' },
        { name: 'idx_member_del_balance', ddl: 'ADD KEY idx_member_del_balance (is_deleted, balance)' },
        { name: 'idx_member_del_birthday', ddl: 'ADD KEY idx_member_del_birthday (is_deleted, status, birthday_md)' },
        { name: 'ft_member_name', ddl: 'ADD FULLTEXT KEY ft_member_name (name) WITH PARSER ngram', mysqlOnly: true },
        { name: 'idx_member_del_phone', ddl: 'ADD KEY idx_member_del_phone (is_deleted, phone)' },
        { name: 'idx_member_category_del', ddl: 'ADD KEY idx_member_category_del (member_category_id, is_deleted)' },
        { name: 'idx_member_del_store', ddl: 'ADD KEY idx_member_del_store (is_deleted, store_id)' },
        { name: 'idx_member_del_store_id', ddl: 'ADD KEY idx_member_del_store_id (is_deleted, store_id, id)' },
        { name: 'idx_member_del_name_store', ddl: 'ADD KEY idx_member_del_name_store (is_deleted, name, store_id)' },
        { name: 'idx_member_del_points_balance', ddl: 'ADD KEY idx_member_del_points_balance (is_deleted, points, balance)' },
    ],
};
const SALES_ORDER_INDEX = {
    table: 'sales_order',
    note: '销售单列表排序索引 + 网页收银来源细分列',
    createSql: '',
    columns: [
        {
            name: 'source_platform',
            ddl: "ADD COLUMN source_platform VARCHAR(32) NOT NULL DEFAULT '' COMMENT '网页收银来源细分（安卓 Chrome、iOS Safari 等）'",
        },
    ],
    indexes: [
        { name: 'idx_so_created', ddl: 'ADD KEY idx_so_created (created_at)' },
    ],
};
const MEMBER_ACCOUNT_LOG_INDEX = {
    table: 'member_account_log',
    note: '会员流水按账号类型分页索引',
    createSql: '',
    indexes: [
        { name: 'idx_mal_member_type_id', ddl: 'ADD KEY idx_mal_member_type_id (member_id, account_type, id)' },
    ],
};
const FIN_POST_FAIL = {
    table: 'fin_post_fail',
    note: '记账失败待补（异常/月结拦截的分录留底）',
    createSql: `CREATE TABLE IF NOT EXISTS fin_post_fail (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    store_id BIGINT NOT NULL DEFAULT 0,
    biz_type VARCHAR(32) NOT NULL COMMENT '来源类型',
    biz_no VARCHAR(64) NOT NULL COMMENT '业务单号',
    biz_id BIGINT NOT NULL DEFAULT 0,
    line_no INT NOT NULL DEFAULT 1,
    account VARCHAR(32) NOT NULL DEFAULT '',
    direction TINYINT NOT NULL DEFAULT 1,
    amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    member_id BIGINT NULL,
    channel VARCHAR(30) NOT NULL DEFAULT '',
    period CHAR(7) NOT NULL DEFAULT '' COMMENT '记账期间',
    occurred_at DATETIME NOT NULL COMMENT '业务发生时间',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    reason_type VARCHAR(12) NOT NULL DEFAULT 'error' COMMENT 'error=写库异常 period_closed=期间已月结',
    reason VARCHAR(300) NOT NULL DEFAULT '',
    status TINYINT NOT NULL DEFAULT 0 COMMENT '0 待补记 1 已补记 2 已忽略',
    retry_count INT NOT NULL DEFAULT 0,
    handled_by VARCHAR(64) NULL,
    handled_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_biz_line (biz_type, biz_no, line_no),
    KEY idx_status (status, id),
    KEY idx_period (period)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='记账失败待补'`,
};
const CASHIER_SHIFT_SNAPSHOT = {
    table: 'cashier_shift',
    note: '交班关班现金快照（防退款追溯改写历史差异）',
    createSql: '',
    columns: [
        { name: 'cash_amount', ddl: `ADD COLUMN cash_amount DECIMAL(14,2) NULL COMMENT '关班时的当班现金快照'` },
        { name: 'recharge_cash', ddl: `ADD COLUMN recharge_cash DECIMAL(14,2) NULL COMMENT '关班时的当班充值现金快照'` },
    ],
};
const PAY_WALLET = {
    table: 'sales_payment',
    note: '扫码收款的钱包类型（WECHAT / ALIPAY / UNIONPAY）',
    createSql: '',
    columns: [
        {
            name: 'wallet',
            ddl: `ADD COLUMN wallet VARCHAR(20) NULL COMMENT '钱包类型：WECHAT 微信 / ALIPAY 支付宝 / UNIONPAY 云闪付'`,
        },
    ],
};
const DIST_RESOLVE = {
    table: 'distribution_order',
    note: '配送差异结案留痕（确认损耗 / 补收货）',
    createSql: '',
    columns: [
        { name: 'resolve_type', ddl: `ADD COLUMN resolve_type TINYINT NULL COMMENT '1 确认损耗 2 差异补收'` },
        { name: 'resolve_remark', ddl: `ADD COLUMN resolve_remark VARCHAR(200) NULL COMMENT '结案说明'` },
        { name: 'resolved_at', ddl: `ADD COLUMN resolved_at DATETIME NULL COMMENT '结案时间'` },
        { name: 'resolved_by', ddl: `ADD COLUMN resolved_by VARCHAR(64) NULL COMMENT '结案人'` },
    ],
};
const REQ_ITEM_SHORT = { table: 'distribution_request_item',
    note: '要货明细：审核实发数与缺口原因',
    createSql: '',
    columns: [
        { name: 'short_qty', ddl: `ADD COLUMN short_qty DECIMAL(14,3) NULL COMMENT '供不应求的缺口数量'` },
        { name: 'audit_note', ddl: `ADD COLUMN audit_note VARCHAR(200) NULL COMMENT '审核说明（为什么少发）'` },
    ],
};
const REFUND_SHIFT_OWNER = {
    table: 'sales_refund',
    note: '退款单的班次归属（退款现金进交班现金）',
    createSql: '',
    columns: [
        { name: 'shift_id', ddl: `ADD COLUMN shift_id INT NULL COMMENT '退款执行时所属班次（后台退款可为空）'` },
    ],
};
const SYNC_OFFLINE_RETRY = {
    table: 'sync_offline_order',
    note: '离线单队列：重试次数',
    createSql: '',
    columns: [
        { name: 'retry_count', ddl: `ADD COLUMN retry_count INT NOT NULL DEFAULT 0 COMMENT '重投/重试次数'` },
    ],
};
const RECEIPT_STOCK_POSTED = {
    table: 'purchase_receipt',
    note: '采购入库单：库存与应付是否已记账',
    createSql: '',
    columns: [
        { name: 'stock_posted', ddl: `ADD COLUMN stock_posted TINYINT NOT NULL DEFAULT 1 COMMENT '库存/应付是否已记账：1 已记 0 未记（待审核记账）'` },
    ],
};
const RETURN_STOCK_POSTED = {
    table: 'purchase_return',
    note: '采购退货单：库存与应付是否已冲减',
    createSql: '',
    columns: [
        { name: 'stock_posted', ddl: `ADD COLUMN stock_posted TINYINT NOT NULL DEFAULT 1 COMMENT '库存/应付是否已冲减：1 已冲 0 未冲（待审核冲减）'` },
    ],
};
const OPEN_APP = {
    table: 'open_app',
    note: '开放接口应用登记（授权门店、授权能力、限流与白名单）',
    createSql: `CREATE TABLE IF NOT EXISTS open_app (
    id INT AUTO_INCREMENT PRIMARY KEY,
    app_id VARCHAR(32) NOT NULL COMMENT '应用标识 opl_xxx，对接方写死在自己代码里',
    app_name VARCHAR(64) NOT NULL DEFAULT '' COMMENT '应用名称（美团/抖音/自建连接器等）',
    secret_enc VARCHAR(255) NOT NULL DEFAULT '' COMMENT '签名密钥（AES 加密存储，明文只在新增/重置时回一次）',
    stores VARCHAR(255) NOT NULL DEFAULT '' COMMENT '授权门店ID，逗号分隔；空=授权全部门店',
    scopes VARCHAR(255) NOT NULL DEFAULT '' COMMENT '授权能力，逗号分隔；空=全部',
    notify_url VARCHAR(255) NOT NULL DEFAULT '' COMMENT '回调地址（登记用，收单回调在第二步接）',
    ip_whitelist VARCHAR(255) NOT NULL DEFAULT '' COMMENT '来源IP白名单，逗号分隔，支持 10.0.0.* 前缀通配；空=不限',
    rate_per_min INT NOT NULL DEFAULT 120 COMMENT '每分钟调用上限',
    rate_per_sec DECIMAL(6,2) NOT NULL DEFAULT 1.20 COMMENT '每秒调用上限（令牌桶平均速率），0=不限',
    rows_per_hour INT NOT NULL DEFAULT 30000 COMMENT '每小时累计取数行数上限，0=不限',
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 0 停用',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    last_used_at DATETIME NULL COMMENT '最近一次调用时间',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_app_id (app_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='开放接口应用登记'`,
    columns: [
        { name: 'rate_per_sec', ddl: `ADD COLUMN rate_per_sec DECIMAL(6,2) NOT NULL DEFAULT 1.20 COMMENT '每秒调用上限（令牌桶平均速率），0=不限'` },
        { name: 'rows_per_hour', ddl: `ADD COLUMN rows_per_hour INT NOT NULL DEFAULT 30000 COMMENT '每小时累计取数行数上限，0=不限'` },
    ],
};
const OPEN_CALL_LOG = {
    table: 'open_call_log',
    note: '开放接口调用留痕（审计与排查）',
    createSql: `CREATE TABLE IF NOT EXISTS open_call_log (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    app_id VARCHAR(32) NOT NULL DEFAULT '' COMMENT '调用方应用',
    method VARCHAR(10) NOT NULL DEFAULT '',
    path VARCHAR(200) NOT NULL DEFAULT '' COMMENT '接口路径（不含查询串）',
    query VARCHAR(500) NOT NULL DEFAULT '' COMMENT '查询串原文',
    body_hash CHAR(64) NOT NULL DEFAULT '' COMMENT '报文摘要（GET 记空串的 SHA256）',
    biz_code INT NOT NULL DEFAULT 0 COMMENT '业务返回码：0 成功，其余见 common/result.ts',
    http_status INT NOT NULL DEFAULT 200 COMMENT '真实 HTTP 状态（业务失败恒 200，仅 401/403 例外）',
    cost_ms INT NOT NULL DEFAULT 0,
    ip VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_app_time (app_id, created_at),
    KEY idx_time (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='开放接口调用留痕'`,
};
const OPEN_TAKEAWAY_ORDER = {
    table: 'open_takeaway_order',
    note: '外卖收单记录（原始报文、匹配结果、落到本地哪一单）',
    createSql: `CREATE TABLE IF NOT EXISTS open_takeaway_order (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    app_id VARCHAR(32) NOT NULL DEFAULT '' COMMENT '推单的开放应用',
    platform VARCHAR(20) NOT NULL DEFAULT '' COMMENT '平台代码 MEITUAN/DOUYIN/ELEME/TAKEAWAY',
    ext_order_no VARCHAR(64) NOT NULL DEFAULT '' COMMENT '平台单号（幂等键之一）',
    store_code VARCHAR(50) NOT NULL DEFAULT '' COMMENT '平台传的门店编码（对我们 store.code）',
    store_id INT NOT NULL DEFAULT 0 COMMENT '落定的本地门店',
    goods_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '商品实收金额（入账口径）',
    pay_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '顾客实付（含配送费包装费，仅留档对账）',
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1 已落单 2 待处理（菜品对不上） 3 失败',
    local_order_id BIGINT NULL COMMENT '落成的本地订单 id',
    local_order_no VARCHAR(32) NOT NULL DEFAULT '' COMMENT '本地销售单号',
    result_msg VARCHAR(255) NOT NULL DEFAULT '' COMMENT '结果说明（失败原因 / 哪个菜品对不上）',
    raw_body MEDIUMTEXT COMMENT '平台原始报文，原样留档',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_platform_order (platform, ext_order_no),
    KEY idx_app_time (app_id, created_at),
    KEY idx_status (status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='外卖收单记录'`,
};
const OPEN_TAKEAWAY_ITEM_MAP = {
    table: 'open_takeaway_item_map',
    note: '外卖菜品映射（平台菜品码/条码 → 本地商品）',
    createSql: `CREATE TABLE IF NOT EXISTS open_takeaway_item_map (
    id INT AUTO_INCREMENT PRIMARY KEY,
    platform VARCHAR(20) NOT NULL DEFAULT '' COMMENT '平台代码；空=所有平台通用',
    ext_item_code VARCHAR(64) NOT NULL DEFAULT '' COMMENT '平台菜品码或平台条码',
    ext_item_name VARCHAR(100) NOT NULL DEFAULT '' COMMENT '平台菜品名（配的时候好认）',
    local_product_id INT NOT NULL DEFAULT 0 COMMENT '本地商品 id',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 0 停用',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_platform_item (platform, ext_item_code)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='外卖菜品映射'`,
};
const INVENTORY_BATCH = {
    table: 'inventory_batch',
    note: '批次结存（先进先出扣减的账）',
    createSql: `CREATE TABLE IF NOT EXISTS inventory_batch (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    store_id BIGINT NOT NULL,
    warehouse_id BIGINT NOT NULL,
    product_id BIGINT NOT NULL,
    batch_no VARCHAR(50) NOT NULL COMMENT '批次号：入库时自动生成',
    quantity DECIMAL(12,3) NOT NULL DEFAULT 0.000 COMMENT '结存数量（基本单位）',
    in_qty DECIMAL(12,3) NOT NULL DEFAULT 0.000 COMMENT '累计入库数量',
    amount DECIMAL(14,2) NOT NULL DEFAULT 0.00 COMMENT '结存金额 = 结存数量 × 批次单价',
    cost_price DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '批次单价（含采购费用分摊后的入库价）',
    production_date DATE NULL COMMENT '生产日期',
    expire_date DATE NULL COMMENT '有效期至',
    in_date DATETIME NULL COMMENT '入库时间：先进先出排序键',
    source_type TINYINT NOT NULL DEFAULT 1 COMMENT '1收货 2退货入库 3调拨入 4盘盈 5其他',
    source_no VARCHAR(50) NULL COMMENT '来源单号',
    status TINYINT NOT NULL DEFAULT 1 COMMENT '1有效 0已清空',
    KEY idx_batch (store_id, warehouse_id, product_id),
    KEY idx_fifo (store_id, warehouse_id, product_id, in_date, id),
    KEY idx_expire (expire_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='批次结存（真批次核算）'`,
    columns: [
        { name: 'in_qty', ddl: `ADD COLUMN in_qty DECIMAL(12,3) NOT NULL DEFAULT 0.000 COMMENT '累计入库数量'` },
        { name: 'amount', ddl: `ADD COLUMN amount DECIMAL(14,2) NOT NULL DEFAULT 0.00 COMMENT '结存金额'` },
        { name: 'in_date', ddl: `ADD COLUMN in_date DATETIME NULL COMMENT '入库时间：先进先出排序键'` },
        { name: 'source_type', ddl: `ADD COLUMN source_type TINYINT NOT NULL DEFAULT 1 COMMENT '1收货 2退货入库 3调拨入 4盘盈 5其他'` },
        { name: 'source_no', ddl: `ADD COLUMN source_no VARCHAR(50) NULL COMMENT '来源单号'` },
        { name: 'status', ddl: `ADD COLUMN status TINYINT NOT NULL DEFAULT 1 COMMENT '1有效 0已清空'` },
    ],
    indexes: [
        { name: 'idx_fifo', ddl: `ADD KEY idx_fifo (store_id, warehouse_id, product_id, in_date, id)` },
        { name: 'idx_expire', ddl: `ADD KEY idx_expire (expire_date)` },
    ],
};
const CATEGORY_BATCH_FLAG = {
    table: 'product_category',
    note: '品类级批次管理开关',
    createSql: '',
    columns: [
        { name: 'batch_manage', ddl: `ADD COLUMN batch_manage TINYINT(4) NOT NULL DEFAULT 0 COMMENT '1=该品类下商品按批次管理库存'` },
    ],
};
const SALES_ITEM_PKG = {
    table: 'sales_order_item',
    note: '销售明细包装单位（生鲜双单位）',
    createSql: '',
    columns: [
        { name: 'package_id', ddl: `ADD COLUMN package_id INT NULL COMMENT '按包装卖出时的包装ID（product_package.id）'` },
        { name: 'package_name', ddl: `ADD COLUMN package_name VARCHAR(50) NULL COMMENT '包装单位名（盒/个/袋），按主单位卖的行为空'` },
        { name: 'qty_pkg', ddl: `ADD COLUMN qty_pkg DECIMAL(14,3) NULL COMMENT '卖出包装数（qty = qty_pkg × 换算系数）'` },
    ],
};
const STORE_DEPOSIT = {
    table: 'store_deposit',
    note: '门店存款单（收银现金存银行）',
    createSql: `CREATE TABLE IF NOT EXISTS store_deposit (
    id INT AUTO_INCREMENT PRIMARY KEY,
    deposit_no VARCHAR(32) NOT NULL COMMENT '存款单号（CK 前缀）',
    store_id INT NOT NULL DEFAULT 0 COMMENT '门店ID',
    deposit_date DATE NOT NULL COMMENT '存款日期',
    amount DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '存款金额（元）',
    deposit_way TINYINT NOT NULL DEFAULT 1 COMMENT '1 现金存入 2 转账存入 3 其他',
    bank_name VARCHAR(100) NOT NULL DEFAULT '' COMMENT '开户行',
    bank_account VARCHAR(64) NOT NULL DEFAULT '' COMMENT '存入账号',
    handler VARCHAR(50) NOT NULL DEFAULT '' COMMENT '经办人',
    handover VARCHAR(50) NOT NULL DEFAULT '' COMMENT '交款人（收银员/班次责任人）',
    status TINYINT NOT NULL DEFAULT 0 COMMENT '0 待审核 1 已审核 2 已作废',
    posted TINYINT NOT NULL DEFAULT 0 COMMENT '1 已落账务流水（幂等标记）',
    is_deleted TINYINT NOT NULL DEFAULT 0 COMMENT '1 已删除（软删，列表不再出现）',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    created_by INT NULL COMMENT '制单人',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    audited_by INT NULL COMMENT '审核人',
    audited_at DATETIME NULL COMMENT '审核时间',
    UNIQUE KEY uk_store_deposit_no (deposit_no),
    KEY idx_store_deposit_date (store_id, deposit_date),
    KEY idx_store_deposit_status (store_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店存款单'`,
    columns: [],
};
const STORE_CASH_BILL = {
    table: 'store_cash_bill',
    note: '门店收支单（营业外收支）',
    createSql: `CREATE TABLE IF NOT EXISTS store_cash_bill (
    id INT AUTO_INCREMENT PRIMARY KEY,
    bill_no VARCHAR(32) NOT NULL COMMENT '收支单号（SZ 前缀）',
    store_id INT NOT NULL DEFAULT 0 COMMENT '门店ID',
    bill_date DATE NOT NULL COMMENT '业务日期',
    bill_type TINYINT NOT NULL DEFAULT 2 COMMENT '1 收入 2 支出',
    item_name VARCHAR(50) NOT NULL DEFAULT '' COMMENT '收支项目（水电费/房租/废品收入…）',
    amount DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '金额（元，正数）',
    pay_way TINYINT NOT NULL DEFAULT 1 COMMENT '1 现金 2 银行 3 其他',
    party VARCHAR(100) NOT NULL DEFAULT '' COMMENT '对方单位/人',
    handler VARCHAR(50) NOT NULL DEFAULT '' COMMENT '经办人',
    status TINYINT NOT NULL DEFAULT 0 COMMENT '0 待审核 1 已审核 2 已作废',
    posted TINYINT NOT NULL DEFAULT 0 COMMENT '1 已落账务流水（幂等标记）',
    is_deleted TINYINT NOT NULL DEFAULT 0 COMMENT '1 已删除（软删，列表不再出现）',
    remark VARCHAR(200) NOT NULL DEFAULT '',
    created_by INT NULL COMMENT '制单人',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    audited_by INT NULL COMMENT '审核人',
    audited_at DATETIME NULL COMMENT '审核时间',
    UNIQUE KEY uk_store_cash_bill_no (bill_no),
    KEY idx_store_cash_bill_date (store_id, bill_date),
    KEY idx_store_cash_bill_status (store_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店收支单'`,
    columns: [],
};
const SYS_COL_SETTING = {
    table: 'sys_col_setting',
    note: '列表公共列设置（管理员统一定，全店共用）',
    createSql: `CREATE TABLE IF NOT EXISTS sys_col_setting (
    id INT AUTO_INCREMENT PRIMARY KEY,
    page VARCHAR(40) NOT NULL COMMENT '页面键（products=商品档案）',
    config TEXT NULL COMMENT '列配置 JSON：[{key,show,title,w}]',
    updated_by INT NULL COMMENT '最后修改人ID',
    updated_by_name VARCHAR(50) NOT NULL DEFAULT '' COMMENT '最后修改人姓名（用户改名后仍可追溯）',
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_col_setting_page (page)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='列表公共列设置'`,
    columns: [],
};
exports.SCHEMA_TABLES = [
    FIN_LEDGER, FIN_PERIOD, FIN_RECONCILE_RUN, DOC_FLOW_LOG,
    SYS_CUSTOM_FIELD, PRODUCT_EXT, MEMBER_EXT,
    SALES_ORDER_INDEX, MEMBER_ACCOUNT_LOG_INDEX,
    FIN_POST_FAIL, CASHIER_SHIFT_SNAPSHOT, DIST_RESOLVE, REQ_ITEM_SHORT, SYNC_OFFLINE_RETRY,
    REFUND_SHIFT_OWNER, RECEIPT_STOCK_POSTED, RETURN_STOCK_POSTED, PAY_WALLET,
    OPEN_APP, OPEN_CALL_LOG,
    OPEN_TAKEAWAY_ORDER, OPEN_TAKEAWAY_ITEM_MAP,
    INVENTORY_BATCH, CATEGORY_BATCH_FLAG,
    SALES_ITEM_PKG,
    STORE_DEPOSIT, STORE_CASH_BILL,
    SYS_COL_SETTING,
];
function planSchema(shape, defs = exports.SCHEMA_TABLES, opts = {}) {
    const dialect = opts.dialect || 'mysql';
    const plan = { createTables: [], addColumns: [], addIndexes: [], skipped: [] };
    for (const def of defs) {
        if (!shape.tables.has(def.table)) {
            if (def.createSql)
                plan.createTables.push(def);
            else
                plan.skipped.push(def.table);
            continue;
        }
        const cols = shape.columns.get(def.table) || new Set();
        const idxs = shape.indexes.get(def.table) || new Set();
        let touched = false;
        for (const c of def.columns || []) {
            if (!cols.has(c.name)) {
                plan.addColumns.push({ table: def.table, column: c });
                touched = true;
            }
        }
        for (const i of def.indexes || []) {
            if (i.mysqlOnly && dialect !== 'mysql') {
                if (!idxs.has(i.name))
                    plan.skipped.push(`${def.table}.${i.name}（${dialect} 不支持，跳过）`);
                touched = true;
                continue;
            }
            if (!idxs.has(i.name)) {
                plan.addIndexes.push({ table: def.table, index: i });
                touched = true;
            }
        }
        if (!touched)
            plan.skipped.push(def.table);
    }
    return plan;
}
function planIsEmpty(plan) {
    return !plan.createTables.length && !plan.addColumns.length && !plan.addIndexes.length;
}
function describePlan(plan) {
    const parts = [];
    if (plan.createTables.length)
        parts.push(`建表 ${plan.createTables.map((t) => t.table).join('、')}`);
    if (plan.addColumns.length)
        parts.push(`补列 ${plan.addColumns.map((c) => `${c.table}.${c.column.name}`).join('、')}`);
    if (plan.addIndexes.length)
        parts.push(`补索引 ${plan.addIndexes.map((i) => `${i.table}.${i.index.name}`).join('、')}`);
    return parts.length ? parts.join('；') : '结构已是最新';
}
//# sourceMappingURL=schema-registry.js.map