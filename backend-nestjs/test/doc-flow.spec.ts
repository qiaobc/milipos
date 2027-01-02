import {
  DOC_ACTION_LIST,
  DOC_STATUS,
  DOC_TRANSITIONS,
  actionsOf,
  actionTitle,
  canTransition,
  isFinal,
  logDocTransition,
  pathTo,
  statusColor,
  statusTitle,
} from '../src/common/doc-flow';
import { DOC_KINDS, getKind, kindSummaries, statusKey } from '../src/modules/doc-flow/doc-kinds';

/**
 * 统一单据状态机测试。
 * 锁的是「哪种状态能做什么动作」——这是以前散落在各模块 if 判断里、
 * 最容易出现「页面能点后端拒绝」的地方。
 */
describe('DocFlow 状态与动作', () => {
  test('五态齐备、中文名与配色不缺', () => {
    expect(Object.values(DOC_STATUS)).toEqual(['draft', 'submitted', 'approved', 'completed', 'voided']);
    expect(statusTitle('submitted')).toBe('已提交');
    expect(statusColor('completed')).toBe('success');
    expect(statusColor('voided')).toBe('danger');
    expect(statusTitle('乱码')).toBe('乱码'); // 未知状态原样返回，不抛错
  });

  test('草稿只能提交或作废', () => {
    expect(actionsOf('draft').map((a) => a.action)).toEqual(['submit', 'void']);
    expect(canTransition('draft', 'approve')).toBe(false);
    expect(canTransition('draft', 'submit')).toBe(true);
  });

  test('已提交能审核、撤回、作废', () => {
    expect(actionsOf('submitted').map((a) => a.action)).toEqual(['approve', 'withdraw', 'void']);
  });

  test('终态不可再动', () => {
    expect(isFinal('completed')).toBe(true);
    expect(isFinal('voided')).toBe(true);
    expect(actionsOf('completed')).toEqual([]);
    expect(actionsOf('voided')).toEqual([]);
  });

  test('非法状态与非法动作一律拒绝，不抛异常', () => {
    expect(canTransition(null, 'submit')).toBe(false);
    expect(canTransition('非状态', 'submit')).toBe(false);
    expect(actionsOf(undefined)).toEqual([]);
  });

  test('动作中文名', () => {
    expect(actionTitle('approve')).toBe('审核');
    expect(actionTitle('void')).toBe('作废');
    expect(DOC_ACTION_LIST).toHaveLength(6);
  });
});

describe('DocFlow 路径 pathTo（一步到位也要按状态机走）', () => {
  test('本来就是目标状态时返回空路径', () => {
    expect(pathTo('submitted', 'submitted')).toEqual([]);
  });

  test('草稿到完成是提交→审核→完成三步', () => {
    expect(pathTo('draft', 'completed')).toEqual(['submit', 'approve', 'complete']);
  });

  test('已提交直接完成是审核→完成两步（转供应商单生效就是这种）', () => {
    expect(pathTo('submitted', 'completed')).toEqual(['approve', 'complete']);
  });

  test('终态走不到任何地方', () => {
    expect(pathTo('completed', 'draft')).toBeNull();
    expect(pathTo('voided', 'submitted')).toBeNull();
  });

  test('反审核能退回已提交', () => {
    expect(pathTo('approved', 'submitted')).toEqual(['unapprove']);
  });

  test('每个状态都能作废（除了已完成）', () => {
    expect(pathTo('draft', 'voided')).toEqual(['void']);
    expect(pathTo('submitted', 'voided')).toEqual(['void']);
    expect(pathTo('approved', 'voided')).toEqual(['void']);
    expect(pathTo('completed', 'voided')).toBeNull();
  });

  test('迁移表里没有自环（否则 pathTo 会死循环）', () => {
    for (const [from, list] of Object.entries(DOC_TRANSITIONS)) {
      for (const t of list) expect(t.to).not.toBe(from);
    }
  });
});

describe('单据类型登记表', () => {
  test('老数字状态转字符串 key', () => {
    expect(statusKey(1)).toBe('1');
    expect(statusKey(' 2 ')).toBe('2');
    expect(statusKey(null)).toBe('');
  });

  test('未登记的类型不猜表名', () => {
    expect(getKind('sales_order')).not.toBeNull();
    expect(getKind('not_exists')).toBeNull();
    expect(getKind('')).toBeNull();
  });

  test('转供应商单是受管类型，有审核与作废两个动作', () => {
    const k = DOC_KINDS['product_supplier_transfer'];
    expect(k.actions?.map((a) => a.action)).toEqual(['approve', 'void']);
    expect(k.actions?.find((a) => a.action === 'approve')?.perm).toBe('product:transfer:audit');
    expect(k.toDoc['1']).toBe('submitted');
    expect(k.toDoc['2']).toBe('completed');
  });

  test('退款单只做轨迹展示（不由统一入口写状态）', () => {
    const k = DOC_KINDS['sales_refund'];
    expect(k.actions).toBeUndefined();
    expect(k.toDoc['5']).toBe('completed');
    expect(k.legacyTitle['6']).toBe('退款失败');
  });

  test('销售单与充值单的状态映射完整', () => {
    expect(DOC_KINDS['sales_order'].toDoc['5']).toBe('draft');   // 挂单 = 草稿
    expect(DOC_KINDS['sales_order'].toDoc['3']).toBe('voided');  // 已退款 = 作废
    expect(DOC_KINDS['member_recharge'].toDoc['2']).toBe('voided');
  });

  test('概要接口给前端的数据形状齐全', () => {
    const list = kindSummaries();
    expect(list.length).toBe(4);
    const transfer = list.find((x) => x.key === 'product_supplier_transfer')!;
    expect(transfer.governed).toBe(true);
    expect(transfer.statuses.find((s) => s.value === '2')?.docStatus).toBe('completed');
    expect(list.find((x) => x.key === 'sales_order')!.governed).toBe(false);
  });
});

describe('流转日志写入', () => {
  test('参数被裁剪到列长度，不因超长报错', async () => {
    const calls: any[] = [];
    const fakeExec = { execute: async (sql: string, params?: any[]) => { calls.push({ sql, params }); return {}; } };
    await logDocTransition(fakeExec, {
      kind: 'sales_refund',
      docNo: 'R'.repeat(100),
      docId: 3,
      action: 'approve',
      from: 'submitted',
      to: 'approved',
      reason: 'x'.repeat(300),
      operatorId: 9,
      operatorName: '张三',
      storeId: 4,
      source: 'legacy',
    });
    expect(calls).toHaveLength(1);
    const p = calls[0].params;
    expect(String(p[1])).toHaveLength(64);   // doc_no
    expect(String(p[6])).toHaveLength(200);  // reason
    expect(p[0]).toBe('sales_refund');
    expect(p[10]).toBe('legacy');
  });

  test('落库失败不影响业务（吞掉异常）', async () => {
    const fakeExec = { execute: async () => { throw new Error('table missing'); } };
    await expect(logDocTransition(fakeExec, {
      kind: 'sales_order', docNo: 'O1', action: 'submit',
    })).resolves.toBeUndefined();
  });
});
