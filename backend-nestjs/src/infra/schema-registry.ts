/**
 * 声明式表结构注册表（对标 ERPLite 的 EnsureDatabase + 自动补列）。
 *
 * 为什么改这个：以前每加一张表/一列，就要在 self-migrate.service.ts 里手写一个
 * migrateXXXX() 方法：判断列在不在、拼 ALTER、记账、写日志，400 行的迁移代码里
 * 一半是重复劳动，漏一个判断就会在客户机上抛「Unknown column」。
 *
 * 现在的做法：新表/新列/新索引在这里「声明」一次，启动时自动 diff 出缺什么、补什么，
 * 并记进 sys_upgrade_sql（version='schema'）保证只补一次。
 *
 * 约定：
 *   1. 只放「新增」：不改列类型、不删列、不动数据（改类型和数据迁移仍然写在 self-migrate）；
 *   2. DDL 必须幂等：CREATE TABLE IF NOT EXISTS，列名和索引名不能和老的撞；
 *   3. 规划逻辑 planSchema() 是纯函数（不碰数据库），单测覆盖。
 */

export interface ColumnDef {
  /** 列名（用于判断在不在） */
  name: string;
  /** ALTER TABLE 后半段，形如 `ADD COLUMN xxx int(11) NOT NULL DEFAULT 0 COMMENT '...'` */
  ddl: string;
}

export interface IndexDef {
  /** 索引名（用于判断在不在） */
  name: string;
  /** ALTER TABLE 后半段，形如 `ADD KEY idx_x (a,b)` */
  ddl: string;
  /**
   * 只有 MySQL 支持的索引（目前就是 WITH PARSER ngram 这类全文索引）。
   * MariaDB 没有 ngram 解析器，建了必报 1286 Unknown storage engine，而且每次启动都会再试一次，
   * 所以在 MariaDB 上直接跳过，不把「建不成」的东西反复塞进执行计划。
   */
  mysqlOnly?: boolean;
}

export interface TableDef {
  /** 表名 */
  table: string;
  /** 建表语句（必须 CREATE TABLE IF NOT EXISTS） */
  createSql: string;
  /** 老表要补的列 */
  columns?: ColumnDef[];
  /** 老表要补的索引 */
  indexes?: IndexDef[];
  /** 这一块管什么（写进启动日志，出问题好定位） */
  note?: string;
}

/** 账务流水：每个业务动作一条，账户维度统一 */
const FIN_LEDGER: TableDef = {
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

/** 会计期间：月结状态与结账时点的合计 */
const FIN_PERIOD: TableDef = {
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

/** 对账快照：每次对账的结果留痕 */
const FIN_RECONCILE_RUN: TableDef = {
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

/** 单据流转轨迹：谁在什么时候把哪张单推到哪个状态 */
const DOC_FLOW_LOG: TableDef = {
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

/**
 * 自定义字段定义（1.31.0）。
 * 值不动态加列，统一存 product.ext_json / member.ext_json 一列 JSON：
 * 动态加列会让「每客户一套表结构」，备份升级排障全乱。
 */
const SYS_CUSTOM_FIELD: TableDef = {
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

/**
 * 商品/会员的扩展值列（老库缺就用 ALTER 补上，全新库建表语句里也声明了，
 * 这里补的是「1.31 之前建的库」）。
 */
const PRODUCT_EXT: TableDef = {
  table: 'product',
  note: '商品自定义字段值 + 商品列表/搜索索引',
  createSql: '', // 表本来就有，这里只补列
  columns: [
    { name: 'ext_json', ddl: `ADD COLUMN ext_json TEXT NULL COMMENT '自定义字段值(JSON)'` },
    // 商品级批次开关（1.46.0）：成本核算口径选「批次」时全局生效、这一位不看不写；
    // 选「移动加权平均」时，只有这一位=1（或所属品类=1）的商品才按批扣减，老客户零影响
    { name: 'batch_manage', ddl: `ADD COLUMN batch_manage TINYINT(4) NOT NULL DEFAULT 0 COMMENT '1=按批次管理库存（口径选移动加权时按商品单独开）'` },
  ],
  // 商品档案浏览的分页索引（1.44.2，2026-12-29 用 20 万商品实测）。
  // 老表只有 PRIMARY / uk_store_sku / idx_barcode / idx_name / idx_store_cat / idx_is_prize，
  // 列表 `WHERE p.is_deleted=0 ... ORDER BY p.id LIMIT ? OFFSET ?` 没有以 is_deleted 打头的索引，
  // 只能把 20 万行整表扫出来再 filesort，每页实测 24~28 秒（EXPLAIN: type=ALL + Using filesort）。
  //   idx_product_del_id       (is_deleted, id)       → 列表顺索引取这一页 id
  //   idx_product_del_name     (is_deleted, name)     → 搜索框按品名前缀走范围扫
  //   idx_product_del_sku      (is_deleted, sku)      → 按商品编码前缀；uk_store_sku 首列是 store_id，单独用不了
  //   idx_product_del_barcode  (is_deleted, barcode)  → 按条码前缀
  //   idx_product_del_mnemonic (is_deleted, mnemonic) → 按拼音码前缀
  // 只增不改：老库启动时由声明式迁移自动补；商品表通常几千到几万行，建索引秒级完成。
  indexes: [
    { name: 'idx_product_del_id', ddl: 'ADD KEY idx_product_del_id (is_deleted, id)' },
    { name: 'idx_product_del_name', ddl: 'ADD KEY idx_product_del_name (is_deleted, name)' },
    { name: 'idx_product_del_sku', ddl: 'ADD KEY idx_product_del_sku (is_deleted, sku)' },
    { name: 'idx_product_del_barcode', ddl: 'ADD KEY idx_product_del_barcode (is_deleted, barcode)' },
    { name: 'idx_product_del_mnemonic', ddl: 'ADD KEY idx_product_del_mnemonic (is_deleted, mnemonic)' },
    // 品名中间串（1.44.12）：搜「土豆」要能搜到「黄心土豆 散装」。
    // 没有它时品名中段只能 LIKE '%土豆%' 全表扫（20 万行 2.4 秒），只能靠前缀命中兜着，
    // 于是前缀一旦命中就把中间串整段丢了（真实缺陷）。ngram 中文分词，短语检索等于中间串匹配。
    // 坑（1.44.16 实测线上）：WITH PARSER ngram 是 MySQL 独有，MariaDB 10.x 没有这个解析器，
    // 建索引直接报 1286 Unknown storage engine 'ngram'。老写法每次启动都重试一次、次次失败，
    // 日志里刷一条「补齐索引失败」。所以标成 mysqlOnly：MariaDB 上不试，代码自动走 LIKE 兜底。
    { name: 'ft_product_name', ddl: 'ADD FULLTEXT KEY ft_product_name (name) WITH PARSER ngram', mysqlOnly: true },
    // 品牌/分类维度的筛选与计数（1.44.23，2026-12-30 用 20 万商品实测）。
    // 品牌列表里每个品牌挂一句 `SELECT COUNT(*) FROM product WHERE brand_id=?`，
    // 老表没有 brand_id 索引，EXPLAIN 是 ref=const 只用到 is_deleted，即每个品牌都要扫 9.85 万行，
    // 36 个品牌一串起来接口 12~13 秒。补 (is_deleted, brand_id) 后按品牌直接落索引；
    // 商品列表按品牌/分类筛选、分类树的商品计数走同一条索引，一起变快。
    { name: 'idx_product_del_brand', ddl: 'ADD KEY idx_product_del_brand (is_deleted, brand_id)' },
    { name: 'idx_product_del_category', ddl: 'ADD KEY idx_product_del_category (is_deleted, category_id)' },
    // 门店视角的品名前缀搜索（1.47.1，2026-12-31 用 20 万商品实测）：
    // 门店条件是 `(p.store_id=? OR p.store_id=0)`，配上 name LIKE 'kw%' 时 (is_deleted,name) 扫到命中行
    // 还要逐行回表判 store_id，2.5 万条命中的关键词实测单条 UNION 分支 5.9 秒；把 store_id 并进索引
    // 做成覆盖后同样的查询降到 0.5 秒级。总部视角（不带 store 条件）不受影响，仍走 idx_product_del_name。
    { name: 'idx_product_del_name_store', ddl: 'ADD KEY idx_product_del_name_store (is_deleted, name, store_id)' },
    // 按供应商数商品（1.54.16，2027-01-02 用 20 万商品实测）：
    // 供应商档案列表与全量下拉接口里，每个供应商都挂一句
    //   SELECT COUNT(*) FROM product p WHERE p.supplier_id=? AND p.is_deleted=0
    // 老表没有 supplier_id 索引，EXPLAIN 只能拿 (is_deleted,...) 系列的 is_deleted 打头（key_len=2）
    // 扫 9.85 万行，4 个供应商串起来接口 1.25~1.63 秒；而供应商下拉被商品档案、采购订单、入库、
    // 结算等 13 个前端片段调用，等于这些页面打开时都白等一秒多，供应商档案页首屏还会先空一片
    // （用户看到的是「共 0 条 / 暂无供应商」，等一秒多才变出来，很像数据丢了）。
    // 补 (is_deleted, supplier_id) 后同样的子查询走覆盖索引（Using index），接口降到 4~25ms；
    // 经营方式核验、删除前校验、转供应商单里的同类计数一起变快。
    { name: 'idx_product_del_supplier', ddl: 'ADD KEY idx_product_del_supplier (is_deleted, supplier_id)' },
  ],
};

/**
 * 会员表：自定义字段值 + 百万级会员的列表/搜索索引（1.44.x）。
 *
 * 为什么补索引：2026-12-29 用 100 万条会员实测，会员列表 EXPLAIN 是
 * type=ALL + Using temporary; Using filesort（全表扫 98 万行再排序），首页 30 秒；
 * 后台搜索框四个字段 LIKE '%kw%' 13~21 秒。根因就是没有以 is_deleted 打头的复合索引：
 *   - idx_member_del_id      (is_deleted, id)         → 列表 ORDER BY id DESC 直接顺着索引取 20 行
 *   - idx_member_del_created (is_deleted, created_at) → 首页看板「今日新增会员」计数走索引
 *   - idx_member_del_name    (is_deleted, name)       → 搜索框改成前缀匹配后按姓名开头走范围扫
 * 只增不改，老库升级时按注册表自动补；索引名不能和已有索引撞名（已有 uk_member_no/idx_phone 等）。
 */
const MEMBER_EXT: TableDef = {
  table: 'member',
  note: '会员自定义字段值 + 百万级列表/搜索索引',
  createSql: '',
  columns: [
    { name: 'ext_json', ddl: `ADD COLUMN ext_json TEXT NULL COMMENT '自定义字段值(JSON)'` },
    // 手机号倒序（1.44.x）：顾客报「后四位」是门店最常见的查法，
    // 正序索引搜不了尾号，存一份倒序再建索引，尾号搜索就变成前缀搜索。
    // STORED 生成列由数据库自己算，写会员的代码一行都不用改。
    { name: 'phone_rev', ddl: `ADD COLUMN phone_rev VARCHAR(32) GENERATED ALWAYS AS (REVERSE(phone)) STORED COMMENT '手机号倒序(支持按尾号搜索)'` },
    // 生日月日 MMDD（1.44.10）：生日提醒原来对 100 万会员逐行算天数再过滤（实测 4.1~5.4 秒）。
    // 用 VIRTUAL 虚拟列（不占存储、写会员的代码不用改），配下面的 (is_deleted,status,birthday_md)
    // 索引后，查询先把「今天起 d 天」展开成 MMDD 列表走索引筛出几十个候选，再算天数（2~14 毫秒）。
    // birthday 为空的会员算出 NULL，NULL 不参与 IN 匹配，正好被自动排除。
    { name: 'birthday_md', ddl: `ADD COLUMN birthday_md CHAR(4) GENERATED ALWAYS AS (DATE_FORMAT(birthday,'%m%d')) VIRTUAL COMMENT '生日月日MMDD(虚拟列，供生日提醒走索引)'` },
  ],
  indexes: [
    { name: 'idx_member_del_id', ddl: 'ADD KEY idx_member_del_id (is_deleted, id)' },
    { name: 'idx_member_del_created', ddl: 'ADD KEY idx_member_del_created (is_deleted, created_at)' },
    { name: 'idx_member_del_name', ddl: 'ADD KEY idx_member_del_name (is_deleted, name)' },
    { name: 'idx_member_phone_rev', ddl: 'ADD KEY idx_member_phone_rev (phone_rev)' },
    // 首页看板「会员余额合计」：SUM(balance) 必须读到 balance 本身，原来每行都要回表（实测 4.0 秒）。
    // 覆盖索引里就带着 balance，只扫索引不回表（实测 0.34 秒，100 万会员索引体积 24.6MB）。
    { name: 'idx_member_del_balance', ddl: 'ADD KEY idx_member_del_balance (is_deleted, balance)' },
    // 生日提醒的候选筛选索引：is_deleted/status 定范围，birthday_md 做 IN 等值（配合虚拟列）。
    { name: 'idx_member_del_birthday', ddl: 'ADD KEY idx_member_del_birthday (is_deleted, status, birthday_md)' },
    // 中间串搜索（1.44.11，2026-12-29 百万会员实测）：
    // 顾客报姓名中间字/手机号中间四位时，LIKE '%kw%' 前后都通配，普通索引一个都用不上，
    // 姓名中间串实测 5364~10704ms（哪怕 0 命中也要扫完 100 万行）。
    // 两条路分别按实测选了最快的那种：
    //   ① 姓名 → ngram 全文索引（MySQL 内置中文分词器 ngram_token_size=2 按两字切词），
    //      BOOLEAN 模式短语检索（"秀英"）语义等于 LIKE '%秀英%'，实测 23~92ms；
    //   ② 手机 → 覆盖索引 (is_deleted, phone) 纯索引扫（不回表），实测 420~960ms。
    //      手机号是 11 位定长数字，中间四位在全文索引里分片太常见、短语校验反而更慢（实测 9.7 秒），
    //      所以手机中段不用全文索引，别把它加回来。
    // 坑：card_no/member_no 的中段检索两条路都不管，仍由老 LIKE 兜底。
    // 坑（1.44.16）：与 ft_product_name 同病 —— ngram 解析器只有 MySQL 有，MariaDB 一定报错，
    // 声明成 mysqlOnly 后 MariaDB 不再每次启动白试一遍，会员姓名中段自动走 LIKE 兜底。
    { name: 'ft_member_name', ddl: 'ADD FULLTEXT KEY ft_member_name (name) WITH PARSER ngram', mysqlOnly: true },
    { name: 'idx_member_del_phone', ddl: 'ADD KEY idx_member_del_phone (is_deleted, phone)' },
    // 会员类别的会员数 + 报表按门店取会员（1.44.23，2026-12-30 用 100 万会员实测）。
    //   ① 类别列表原来每个类别挂一句 `COUNT(*) FROM member WHERE member_category_id=? AND is_deleted=0`，
    //      老索引 idx_member_category 只带类别列，is_deleted 得回表判断，EXPLAIN rows≈19.5 万/类别，
    //      7 个类别一串 10 秒。补 (member_category_id, is_deleted) 后计数不出索引。
    //   ② 报表按门店取会员（会员分析的新增/活跃等）补 (is_deleted, store_id)，
    //      单店视角不再回表；总部视角走的是「全部门店」聚合，看下面那条覆盖索引。
    { name: 'idx_member_category_del', ddl: 'ADD KEY idx_member_category_del (member_category_id, is_deleted)' },
    { name: 'idx_member_del_store', ddl: 'ADD KEY idx_member_del_store (is_deleted, store_id)' },
    // 门店视角翻页 + 姓名前缀搜索（1.47.1，2026-12-31 用 100 万会员实测）：
    // ① 门店看到的条件是 `(store_id=? OR store_id=0)`，COUNT 带这个 OR 时优化器放弃索引全表扫，
    //    100 万会员实测 5.9 秒（整页 5.5~6 秒全耗在这条 COUNT，分页大小 1/5/20/50 都是这个数）。
    //    代码侧已改成「本店 + 共享(0)」两条各走 idx_member_del_store 相加（858ms）；
    //    这条 (is_deleted,store_id,id) 再把深页翻页从 filesort 变成顺索引读：第 4 万页 5.2 秒 → 1.7 秒。
    // ② 姓名前缀 + 门店范围：原来 (is_deleted,name) 扫到 10 万条命中后还要逐行回表取 store_id，
    //    单字「张」实测 5.6 秒；把 store_id 并进索引做成覆盖后同一查询 1.2 秒。
    { name: 'idx_member_del_store_id', ddl: 'ADD KEY idx_member_del_store_id (is_deleted, store_id, id)' },
    { name: 'idx_member_del_name_store', ddl: 'ADD KEY idx_member_del_name_store (is_deleted, name, store_id)' },
    // 会员分析报表的「会员总数 / 余额合计 / 积分合计」（1.44.23，2026-12-30 实测）。
    // 这三项是对全部会员做 COUNT/SUM，只带 is_deleted 的索引扫完还得回表读 balance/points，
    // 100 万会员实测 10.9 秒（总部视角没有门店条件，连 idx_member_del_store 也用不上）。
    // 把 points、balance 一起放进索引做成覆盖索引后，同样 SQL 只扫索引，实测 0.74 秒；
    // 索引体积约 25MB/100 万会员。代价是改会员积分/余额时要多维护一条索引，量级可以忽略。
    { name: 'idx_member_del_points_balance', ddl: 'ADD KEY idx_member_del_points_balance (is_deleted, points, balance)' },
  ],
};

/**
 * 销售单表：列表排序索引（1.44.2）。
 *
 * 前台销售流水 / 交班 / 会员消费记录都按 `ORDER BY created_at DESC` 翻页。
 * 老表只有 idx_store_time(store_id, created_at)：门店视角够用，
 * 但总部「全部门店」视角没有以 created_at 打头的索引，几万单以后每页都要
 * 把全表拉出来 filesort。补一条纯 created_at 索引即可（门店视角仍然优先走 idx_store_time）。
 */
const SALES_ORDER_INDEX: TableDef = {
  table: 'sales_order',
  note: '销售单列表排序索引 + 网页收银来源细分列',
  createSql: '',
  columns: [
    // 1.51.2：网页/手机端收银再细分一层「安卓 Chrome / iOS Safari / Windows Edge」，
    // 只给流水展示用，不改 source 枚举（52 张报表与来源筛选口径都不动）。
    // 老单这一列为空串，流水里照旧只显示「Web 收银台」。
    {
      name: 'source_platform',
      ddl: "ADD COLUMN source_platform VARCHAR(32) NOT NULL DEFAULT '' COMMENT '网页收银来源细分（安卓 Chrome、iOS Safari 等）'",
    },
  ],
  indexes: [
    { name: 'idx_so_created', ddl: 'ADD KEY idx_so_created (created_at)' },
  ],
};

/**
 * 会员账务流水表：会员详情右侧「余额/积分流水」的分页索引（1.44.2）。
 *
 * 查询是 `WHERE member_id=? AND account_type=? ORDER BY id DESC LIMIT ? OFFSET ?`。
 * 老索引 idx_member(member_id, created_at) 能筛到人，但排序列不在索引里，
 * 只能把该会员的流水取出来再排序。补 (member_id, account_type, id) 后可顺着索引直接取页。
 */
const MEMBER_ACCOUNT_LOG_INDEX: TableDef = {
  table: 'member_account_log',
  note: '会员流水按账号类型分页索引',
  createSql: '',
  indexes: [
    { name: 'idx_mal_member_type_id', ddl: 'ADD KEY idx_mal_member_type_id (member_id, account_type, id)' },
  ],
};

/**
 * 记账失败待补（1.33.0）。
 *
 * 为什么要有：FinService.post 默认静默，异常只写 log.warn；被月结挡住的期间也只是
 * 塞进 blocked 数组返回，三处调用方（支付/退款/充值）全是 void ...catch(() => null)。
 * 结果就是「账少了这笔钱，但谁也不知道」。这张表把每一条没落成账的分录原样留底，
 * 账务中心能看见、能一键补记、也能显式忽略（写明原因），不再靠人翻日志。
 */
const FIN_POST_FAIL: TableDef = {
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

/**
 * 交班单快照列（1.33.0）。
 *
 * 以前交班的「当班现金」是实时 SUM(sales_payment.amount - refunded_amount)，
 * 次日在旧单上退款，昨天已关班的短款/长款金额会被追溯改写。关班时把现金数写进
 * cash_amount 快照，之后列表一律读快照，差异就不再漂。
 */
const CASHIER_SHIFT_SNAPSHOT: TableDef = {
  table: 'cashier_shift',
  note: '交班关班现金快照（防退款追溯改写历史差异）',
  createSql: '',
  columns: [
    { name: 'cash_amount', ddl: `ADD COLUMN cash_amount DECIMAL(14,2) NULL COMMENT '关班时的当班现金快照'` },
    { name: 'recharge_cash', ddl: `ADD COLUMN recharge_cash DECIMAL(14,2) NULL COMMENT '关班时的当班充值现金快照'` },
  ],
};

/**
 * 支付钱包类型（1.35.0）。
 * 扫码收款以前只记「巨彩付」，后台统计拆不出微信/支付宝/云闪付；
 * 这一列存通道返回的 wayCode，让「支付方式」统计能细到「微信巨彩付 / 支付宝巨彩付 / 银联云闪付」。
 * 旧数据留空，报表按通道名显示，不影响历史口径。
 */
const PAY_WALLET: TableDef = {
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


/**
 * 配送差异结案留痕（distribution_order.resolve_type/remark/at/by）
 * 以前 status=4「有差异」是死状态，没有处理入口，差额永远悬着；
 * 结案方式、处理人、处理时间落到单头上，月结对账时能解释清「这批货少的 6 件去哪了」。
 */
const DIST_RESOLVE: TableDef = {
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

/**
 * 要货单明细的审核缺口（1.33.0）。
 * 总部库存不足时以前只按可用量截断到配送单，要货单 approved_qty 还是申请量，
 * 门店看到「申请 10 收到 6」不知原因；现在回写实发数 + 缺口数 + 一句话原因。
 */
const REQ_ITEM_SHORT: TableDef = {  table: 'distribution_request_item',
  note: '要货明细：审核实发数与缺口原因',
  createSql: '',
  columns: [
    { name: 'short_qty', ddl: `ADD COLUMN short_qty DECIMAL(14,3) NULL COMMENT '供不应求的缺口数量'` },
    { name: 'audit_note', ddl: `ADD COLUMN audit_note VARCHAR(200) NULL COMMENT '审核说明（为什么少发）'` },
  ],
};

/**
 * 退款现金的班次归属（1.33.2）。
 *
 * 以前退款的现金支出不挂班次：当班退给顾客 100 元，收银员当班点钞自然少 100，
 * 但这个 100 在任何班次的账上都不存在，交班差异只能靠人回忆「今天退过钱」。
 * 退款落账时把「执行人当下正在上的那一班」记到 shift_id，关班现金据此扣减；
 * 后台账号不在班次里（没有未关的班）就留空，只在退款台账里体现，不硬塞进某个班。
 */
const REFUND_SHIFT_OWNER: TableDef = {
  table: 'sales_refund',
  note: '退款单的班次归属（退款现金进交班现金）',
  createSql: '',
  columns: [
    { name: 'shift_id', ddl: `ADD COLUMN shift_id INT NULL COMMENT '退款执行时所属班次（后台退款可为空）'` },
  ],
};

/**
 * 离线单队列的重试计数（1.33.0）。
 * sync_offline_order 本来就是老表，但只有 sync_status / fail_reason，没有重试次数：
 * 队列页要显示「这单失败了几次」，重投流程也要能累计次数，所以补一列。
 */
const SYNC_OFFLINE_RETRY: TableDef = {
  table: 'sync_offline_order',
  note: '离线单队列：重试次数',
  createSql: '',
  columns: [
    { name: 'retry_count', ddl: `ADD COLUMN retry_count INT NOT NULL DEFAULT 0 COMMENT '重投/重试次数'` },
  ],
};

/**
 * 采购入库单的「记账标记」（1.33.4）。
 *
 * 以前不管审不审核，创建单据时就把库存、库存流水、供应商应付一起记了，
 * 客户按「审核后才入库」理解时，账面库存与实物永远差一截（未审核单也算进货）。
 * 现在：
 * - 新建时勾「同时审核」→ 立即记账，stock_posted=1；
 * - 不勾 → 只落单据，stock_posted=0，等审核那一刻才加库存/记应付/回写采购单进度；
 * - 反审核会把已记的库存、应付、流水红冲回来，再置 stock_posted=0。
 * 历史单据没有这一列，默认 1（它们创建时确实已经记账了），不会二次入账。
 */
const RECEIPT_STOCK_POSTED: TableDef = {
  table: 'purchase_receipt',
  note: '采购入库单：库存与应付是否已记账',
  createSql: '',
  columns: [
    { name: 'stock_posted', ddl: `ADD COLUMN stock_posted TINYINT NOT NULL DEFAULT 1 COMMENT '库存/应付是否已记账：1 已记 0 未记（待审核记账）'` },
  ],
};

/**
 * 采购退货单的「记账标记」（1.33.5）。
 *
 * 和入库单同一个口径：勾了「同时审核」的退货单创建时就冲减库存与应付，
 * 没勾的先挂待审核，审核那一刻才真正出库、冲应付；反审核把冲减回退。
 * 历史单据没有这一列，默认 1（创建时确实已冲减），不会二次冲减。
 */
const RETURN_STOCK_POSTED: TableDef = {
  table: 'purchase_return',
  note: '采购退货单：库存与应付是否已冲减',
  createSql: '',
  columns: [
    { name: 'stock_posted', ddl: `ADD COLUMN stock_posted TINYINT NOT NULL DEFAULT 1 COMMENT '库存/应付是否已冲减：1 已冲 0 未冲（待审核冲减）'` },
  ],
};

/** 开放接口应用登记：第三方（美团/抖音/自建连接器）拿 app_id + app_secret 来调 /api/open/v1/* */
const OPEN_APP: TableDef = {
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
  // 老库（1.42.0/1.43.0 建的 open_app）没有下面两列，启动时按声明式补列自动加上；
  // 默认值和新建表保持一致，升级后老应用的限流口径立刻生效，不需要人工配。
  columns: [
    { name: 'rate_per_sec', ddl: `ADD COLUMN rate_per_sec DECIMAL(6,2) NOT NULL DEFAULT 1.20 COMMENT '每秒调用上限（令牌桶平均速率），0=不限'` },
    { name: 'rows_per_hour', ddl: `ADD COLUMN rows_per_hour INT NOT NULL DEFAULT 30000 COMMENT '每小时累计取数行数上限，0=不限'` },
  ],
};

/** 开放接口调用留痕：谁、什么时候、从哪、调了哪个接口、返回码与耗时 */
const OPEN_CALL_LOG: TableDef = {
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

/** 外卖收单：平台推来的每一单都留一条（含失败与待处理），对不上账时只能靠原始报文复原 */
const OPEN_TAKEAWAY_ORDER: TableDef = {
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

/** 外卖菜品映射：条码匹配不上时（套餐、平台自建菜品）由人工在这里配一次，之后长期生效 */
const OPEN_TAKEAWAY_ITEM_MAP: TableDef = {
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

/**
 * 批次结存（真批次核算，1.46.0）
 *
 * 老表 inventory_batch 早就存在，但从来没有被写过：收货不落批、出库不按批扣，
 * 全库只有一张报表在「读」它，所以永远是空表。这里把它补成能记账的样子：
 * 补累计入库数量、结存金额、入库时间（先进先出排序键）、来源单号、状态。
 *
 * 坑一：不加唯一键。老客户机上可能已经有人手工塞过同批号多行，
 *       加 UNIQUE 会让启动迁移直接失败、整站起不来；业务侧用「先查后改」保证同批号只有一行。
 * 坑二：amount 是结存金额的冗余，出库按批扣时同步减，报表直接 SUM 就能对账，不用再乘一遍。
 */
const INVENTORY_BATCH: TableDef = {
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

/**
 * 商品级批次开关已并入 PRODUCT_EXT（同一张 product 表只留一条声明，
 * 免得注册表里出现两个 product，自愈时互相打架）。
 */

/** 品类级批次开关：一次把整个品类（含其下商品）纳入批次管理，省得逐个商品点 */
const CATEGORY_BATCH_FLAG: TableDef = {
  table: 'product_category',
  note: '品类级批次管理开关',
  createSql: '',
  columns: [
    { name: 'batch_manage', ddl: `ADD COLUMN batch_manage TINYINT(4) NOT NULL DEFAULT 0 COMMENT '1=该品类下商品按批次管理库存'` },
  ],
};

/**
 * 生鲜双单位（1.47.0）：销售明细补包装维度。
 * 口径：qty 永远记库存单位（菠萝蜜是 kg），qty_pkg 记「卖出几个包装」（3 盒），
 * 两者关系 qty = qty_pkg × 换算系数；报表按 kg 汇总不受影响，小票与明细靠 package_name 打出单位。
 */
const SALES_ITEM_PKG: TableDef = {
  table: 'sales_order_item',
  note: '销售明细包装单位（生鲜双单位）',
  createSql: '',
  columns: [
    { name: 'package_id', ddl: `ADD COLUMN package_id INT NULL COMMENT '按包装卖出时的包装ID（product_package.id）'` },
    { name: 'package_name', ddl: `ADD COLUMN package_name VARCHAR(50) NULL COMMENT '包装单位名（盒/个/袋），按主单位卖的行为空'` },
    { name: 'qty_pkg', ddl: `ADD COLUMN qty_pkg DECIMAL(14,3) NULL COMMENT '卖出包装数（qty = qty_pkg × 换算系数）'` },
  ],
};

/**
 * 门店存款单（1.48.0）：收银员当天的现金交上来、由店长/财务存进银行，这一进一出要有单据。
 * 为什么要单独一张表而不是记「其他出库」：存款不动物库存量，只动钱，
 * 而且要对得上账务中心（现金账户出、银行账户进），所以给它独立单据 + 独立落账。
 */
const STORE_DEPOSIT: TableDef = {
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

/**
 * 门店收支单（1.48.0）：门店日常的水电费、房租、办公用品、废品收入这类零散进出。
 * 口径：收入是现金（或银行）进账，支出是出账，都落账务中心，不掺进销售额里。
 */
const STORE_CASH_BILL: TableDef = {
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

/**
 * 列表公共列设置（1.48.0）：管理员定一套「显示哪些列、表头叫啥、每列多宽、什么顺序」，全店共用。
 * 为什么个人口径不进库：个人设置只跟这台电脑这个浏览器有关，放 localStorage 最省事也不会互相污染；
 * 库里只留「公共」那一份，所以按 page 唯一就够，不用再加 scope 列区分。
 * config 存 JSON 文本 [{key,show,title,w}]，读的一方必须按列白名单洗一遍，
 * 不能直接把库里的东西塞进表格（历史版本删过列，脏数据会把页面搞坏）。
 */
const SYS_COL_SETTING: TableDef = {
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

/** 本轮新增的全部结构声明 */
export const SCHEMA_TABLES: TableDef[] = [
  FIN_LEDGER, FIN_PERIOD, FIN_RECONCILE_RUN, DOC_FLOW_LOG,
  SYS_CUSTOM_FIELD, PRODUCT_EXT, MEMBER_EXT,
  // 1.44.2：分页体检补的两条排序索引（销售单流水、会员账务流水）
  SALES_ORDER_INDEX, MEMBER_ACCOUNT_LOG_INDEX,
  FIN_POST_FAIL, CASHIER_SHIFT_SNAPSHOT, DIST_RESOLVE, REQ_ITEM_SHORT, SYNC_OFFLINE_RETRY,
  REFUND_SHIFT_OWNER, RECEIPT_STOCK_POSTED, RETURN_STOCK_POSTED, PAY_WALLET,
  // 开放接口（1.42.0）：应用登记 + 调用留痕
  OPEN_APP, OPEN_CALL_LOG,
  // 外卖收单（1.43.0）：接单记录 + 菜品映射
  OPEN_TAKEAWAY_ORDER, OPEN_TAKEAWAY_ITEM_MAP,
  // 真批次核算（1.46.0）：批次结存表补齐 + 品类级开关（商品级开关并在 PRODUCT_EXT 里）
  INVENTORY_BATCH, CATEGORY_BATCH_FLAG,
  // 生鲜双单位（1.47.0）：销售明细记包装、单位名、卖出包装数
  SALES_ITEM_PKG,
  // 现金侧单据（1.48.0）：门店存款单 + 门店收支单
  STORE_DEPOSIT, STORE_CASH_BILL,
  // 列表公共列设置（1.48.0）：管理员定一套列显示/标题/列宽/顺序，全店共用
  SYS_COL_SETTING,
];

/** 库里现状（由 self-migrate 从 information_schema 查出来传进来） */
export interface DbShape {
  tables: Set<string>;
  /** 表名 → 已有列名集合（只关心注册表里的表） */
  columns: Map<string, Set<string>>;
  /** 表名 → 已有索引名集合 */
  indexes: Map<string, Set<string>>;
}

export interface SchemaPlan {
  createTables: TableDef[];
  addColumns: Array<{ table: string; column: ColumnDef }>;
  addIndexes: Array<{ table: string; index: IndexDef }>;
  /** 已经齐全的部分，仅用于日志（让用户看到"检查过、没问题"） */
  skipped: string[];
}

/**
 * 纯函数：对比「声明」与「现状」，算出要补什么。
 * 注意：整张表不存在时只建表，不再逐列 ALTER（建表语句里已经有这些列了）。
 *
 * opts.dialect：数据库方言。默认按 mysql 处理（本地和老机其实是 MariaDB，所以调用方要显式传）。
 *   MariaDB 上 mysqlOnly 的索引（ngram 全文索引）直接不排进计划 —— 建不成，只会每次启动白报一次错。
 */
export function planSchema(
  shape: DbShape,
  defs: TableDef[] = SCHEMA_TABLES,
  opts: { dialect?: 'mysql' | 'mariadb' } = {},
): SchemaPlan {
  const dialect = opts.dialect || 'mysql';
  const plan: SchemaPlan = { createTables: [], addColumns: [], addIndexes: [], skipped: [] };
  for (const def of defs) {
    if (!shape.tables.has(def.table)) {
      // 只声明"补列"的项（product/member 的 ext_json）没有建表语句：
      // 这种表本来就该存在，缺了说明库不是正常安装出来的，交给 self-migrate 的体检去报，
      // 这里不能拿空 SQL 去建表（会抛语法错误，把整段自愈打断）。
      if (def.createSql) plan.createTables.push(def);
      else plan.skipped.push(def.table);
      continue;
    }
    const cols = shape.columns.get(def.table) || new Set<string>();
    const idxs = shape.indexes.get(def.table) || new Set<string>();
    let touched = false;
    for (const c of def.columns || []) {
      if (!cols.has(c.name)) {
        plan.addColumns.push({ table: def.table, column: c });
        touched = true;
      }
    }
    for (const i of def.indexes || []) {
      // MariaDB 建不了 ngram 全文索引：不排进计划，日志里标一句方言跳过，别每天刷「补齐索引失败」
      if (i.mysqlOnly && dialect !== 'mysql') {
        if (!idxs.has(i.name)) plan.skipped.push(`${def.table}.${i.name}（${dialect} 不支持，跳过）`);
        touched = true;
        continue;
      }
      if (!idxs.has(i.name)) {
        plan.addIndexes.push({ table: def.table, index: i });
        touched = true;
      }
    }
    if (!touched) plan.skipped.push(def.table);
  }
  return plan;
}

/** 计划是否为空（空就等于"库已经是最新结构"，启动时可以跳过整段） */
export function planIsEmpty(plan: SchemaPlan): boolean {
  return !plan.createTables.length && !plan.addColumns.length && !plan.addIndexes.length;
}

/** 计划的可读描述（写进启动日志/升级记录） */
export function describePlan(plan: SchemaPlan): string {
  const parts: string[] = [];
  if (plan.createTables.length) parts.push(`建表 ${plan.createTables.map((t) => t.table).join('、')}`);
  if (plan.addColumns.length) parts.push(`补列 ${plan.addColumns.map((c) => `${c.table}.${c.column.name}`).join('、')}`);
  if (plan.addIndexes.length) parts.push(`补索引 ${plan.addIndexes.map((i) => `${i.table}.${i.index.name}`).join('、')}`);
  return parts.length ? parts.join('；') : '结构已是最新';
}
