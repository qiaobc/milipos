import {
  SCHEMA_TABLES,
  TableDef,
  DbShape,
  describePlan,
  planIsEmpty,
  planSchema,
} from '../src/infra/schema-registry';

/** 造一个"库里现状" */
function shape(opt: { tables?: string[]; columns?: Record<string, string[]>; indexes?: Record<string, string[]> }): DbShape {
  return {
    tables: new Set(opt.tables || []),
    columns: new Map(Object.entries(opt.columns || {}).map(([k, v]) => [k, new Set(v)])),
    indexes: new Map(Object.entries(opt.indexes || {}).map(([k, v]) => [k, new Set(v)])),
  };
}

const demo: TableDef[] = [
  {
    table: 't_demo',
    createSql: 'CREATE TABLE IF NOT EXISTS t_demo (id BIGINT PRIMARY KEY)',
    columns: [{ name: 'a', ddl: 'ADD COLUMN a INT NOT NULL DEFAULT 0' }],
    indexes: [{ name: 'idx_a', ddl: 'ADD KEY idx_a (a)' }],
  },
];

/**
 * 声明式结构迁移的规划逻辑测试。
 * 关键点：整张表不存在时只建表、不再逐列 ALTER（否则建表后立刻重复 ALTER 同一列）。
 */
describe('planSchema 结构差异规划', () => {
  test('整张表不存在 → 只排建表，不排补列补索引', () => {
    const plan = planSchema(shape({ tables: [] }), demo);
    expect(plan.createTables.map((t) => t.table)).toEqual(['t_demo']);
    expect(plan.addColumns).toEqual([]);
    expect(plan.addIndexes).toEqual([]);
    expect(planIsEmpty(plan)).toBe(false);
  });

  test('表在但列和索引都缺 → 排补列与补索引', () => {
    const plan = planSchema(shape({ tables: ['t_demo'], columns: { t_demo: ['id'] }, indexes: { t_demo: ['PRIMARY'] } }), demo);
    expect(plan.createTables).toEqual([]);
    expect(plan.addColumns.map((c) => `${c.table}.${c.column.name}`)).toEqual(['t_demo.a']);
    expect(plan.addIndexes.map((i) => `${i.table}.${i.index.name}`)).toEqual(['t_demo.idx_a']);
    expect(describePlan(plan)).toContain('补列 t_demo.a');
  });

  test('结构已是最新 → 计划为空，且记录在 skipped 里', () => {
    const plan = planSchema(shape({
      tables: ['t_demo'], columns: { t_demo: ['id', 'a'] }, indexes: { t_demo: ['PRIMARY', 'idx_a'] },
    }), demo);
    expect(planIsEmpty(plan)).toBe(true);
    expect(plan.skipped).toEqual(['t_demo']);
    expect(describePlan(plan)).toBe('结构已是最新');
  });

  test('只缺列不缺索引时，不会重复补索引', () => {
    const plan = planSchema(shape({
      tables: ['t_demo'], columns: { t_demo: ['id'] }, indexes: { t_demo: ['idx_a'] },
    }), demo);
    expect(plan.addColumns).toHaveLength(1);
    expect(plan.addIndexes).toHaveLength(0);
  });

  test('多张表混合：已存在的跳过、缺的建、缺列的补', () => {
    const two: TableDef[] = [
      demo[0],
      { table: 't_old', createSql: 'CREATE TABLE IF NOT EXISTS t_old (id BIGINT PRIMARY KEY)' },
    ];
    const plan = planSchema(shape({ tables: ['t_old'], columns: { t_old: ['id'] }, indexes: { t_old: [] } }), two);
    expect(plan.createTables.map((t) => t.table)).toEqual(['t_demo']);
    expect(plan.skipped).toEqual(['t_old']);
  });

  test('真实注册表：新表都声明了建表语句，老表补列项声明了列补丁', () => {
    const names = SCHEMA_TABLES.map((t) => t.table);
    expect(names).toEqual([
      'fin_ledger', 'fin_period', 'fin_reconcile_run', 'doc_flow_log',
      'sys_custom_field',
      // 下面两项是「老表补列」型：只声明要补的 ext_json，没有建表语句（表本来就有）
      'product', 'member',
      // 1.44.2 分页体检：这两张老表只补排序索引，不建表（销售单流水、会员账务流水）
      'sales_order', 'member_account_log',
      // 1.33.0 新增：记账失败留底、班次现金快照、配送差异结案留痕、要货缺口回写
      'fin_post_fail', 'cashier_shift', 'distribution_order', 'distribution_request_item',
      'sync_offline_order',
      // 1.33.2：退款单的班次归属（退款现金要能进交班现金）
      'sales_refund',
      // 1.33.4：采购入库单记账标记（审核后才入库存/记应付）
      'purchase_receipt',
      // 1.33.5：采购退货单同样加记账标记（审核后才冲减）
      'purchase_return',
      // 1.35.0：收银流水加钱包类型（微信/支付宝/云闪付），只补列不建表
      'sales_payment',
      // 1.42.0 开放接口：应用登记 + 调用留痕；1.43.0 外卖收单：接单记录 + 菜品映射
      // （1.44.0 之前这两批表只进了注册表、没同步这份断言清单，这里补齐）
      'open_app', 'open_call_log', 'open_takeaway_order', 'open_takeaway_item_map',
      // 1.46.0 真批次核算：批次结存表 + 品类级批次开关（商品级开关并在 product 那条里补列）
      'inventory_batch', 'product_category',
      // 1.47.0 生鲜双单位：销售明细老表补「包装、包装名、卖出包装数」三列
      'sales_order_item',
      // 1.48.0 现金侧：门店存款单 + 门店收支单两张新表（审核后记 CASH/BANK 账）
      'store_deposit', 'store_cash_bill',
      // 1.48.0 列设置：列表公共列设置 sys_col_setting（按 page 唯一一条）
      'sys_col_setting',
    ]);
    for (const t of SCHEMA_TABLES) {
      expect(t.note && t.note.length).toBeGreaterThan(0);
      // 三选一：能建表、声明了要补的列、或者只声明索引（1.44.2 起：老表只补排序索引，不建表不补列）
      const canCreate = !!t.createSql && t.createSql.includes('CREATE TABLE IF NOT EXISTS');
      const canPatch = (t.columns?.length ?? 0) > 0;
      const canIndex = (t.indexes?.length ?? 0) > 0;
      expect(canCreate || canPatch || canIndex).toBe(true);
    }
    // 账务流水必须幂等：靠 biz_type+biz_no+line_no 唯一键挡住重复回填
    const ledger = SCHEMA_TABLES.find((t) => t.table === 'fin_ledger')!;
    expect(ledger.createSql).toContain('UNIQUE KEY uk_biz_line');
    // 自定义字段：同一主体下编码唯一，避免出现两个「货架号」
    const cf = SCHEMA_TABLES.find((t) => t.table === 'sys_custom_field')!;
    expect(cf.createSql).toContain('UNIQUE KEY uk_entity_code');
    // 老表补列型不能有建表语句，否则自愈会去建一张已经存在的表
    for (const t of SCHEMA_TABLES.filter((x) => ['product', 'member'].includes(x.table))) {
      expect(t.createSql).toBe('');
    }
  });

  test('空注册表时不排任何动作', () => {
    expect(planIsEmpty(planSchema(shape({}), []))).toBe(true);
  });
});
