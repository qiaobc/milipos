/**
 * 收银动作码字典（与客户端 Models/CashierLog.cs 的 LogAct 一一对应）。
 *
 * 客户端上报时本来就带 action_name / type / risk，这里是**兜底**：
 * 老版本客户端或个别动作没带字段时，后台按码补齐，避免列表里出现空中文名。
 *
 * ⚠️ 码只增不改：改了码，历史日志就对不上了。
 */

/** 动作码 → 中文名 */
export const LOG_ACTION_NAME: Record<string, string> = {
  'goods.add': '录入商品',
  'goods.miss': '扫到无档案商品',
  'goods.blocked': '扫到禁售商品',
  'goods.create': '扫码建档（新建商品档案）',
  'goods.priceask': '未定价商品录入售价',
  'line.remove': '删除商品行',
  'line.price': '改价',
  'line.qty': '改数量',
  'line.discount': '单品打折',
  'line.gift': '手工赠送',
  'bill.discount': '整单打折',
  'bill.manual': '手动金额',
  'bill.clear': '清空/结束本单',
  'hold.create': '挂单',
  'hold.recall': '取单',
  'hold.delete': '丢弃挂单',
  'hold.pricechoice': '取单价差处理',
  'pay.settle': '收款结清',
  'pay.partial': '部分收款',
  'pay.fail': '收款失败',
  'pay.refund': '退款',
  'ticket.print': '补打小票',
  'member.bind': '绑定会员',
  'member.clear': '清除会员',
  'user.login': '登录',
  'user.logout': '退出',
  'shift.close': '交班',
  'perm.auth': '权限授权放行',
};

/** 动作码 → 大类 */
export const LOG_ACTION_TYPE: Record<string, string> = {
  'hold.create': 'hold',
  'hold.recall': 'hold',
  'hold.delete': 'hold',
  'hold.pricechoice': 'hold',
  'pay.settle': 'pay',
  'pay.partial': 'pay',
  'pay.fail': 'pay',
  'pay.refund': 'pay',
  'member.bind': 'member',
  'member.clear': 'member',
  'user.login': 'user',
  'user.logout': 'user',
  'shift.close': 'shift',
  'perm.auth': 'auth',
};

/** 码对应的默认风险等级（客户端没带时兜底） */
export const LOG_ACTION_RISK: Record<string, number> = {
  'line.price': 2,
  'line.discount': 2,
  'bill.discount': 2,
  'bill.manual': 2,
  'line.gift': 2,
  'perm.auth': 2,
  'hold.delete': 1,
  'line.remove': 1,
  'bill.clear': 1,
  'goods.priceask': 1,
  'pay.refund': 1,
  'pay.partial': 1,
  'line.qty': 1,
};

export function actionNameOf(code: string): string {
  return LOG_ACTION_NAME[code] || code || '';
}

export function actionTypeOf(code: string): string {
  if (LOG_ACTION_TYPE[code]) return LOG_ACTION_TYPE[code];
  if (code.indexOf('hold.') === 0) return 'hold';
  if (code.indexOf('pay.') === 0) return 'pay';
  if (code.indexOf('member.') === 0) return 'member';
  if (code.indexOf('user.') === 0) return 'user';
  return 'bill';
}

export function actionRiskOf(code: string): number {
  const r = LOG_ACTION_RISK[code];
  return typeof r === 'number' ? r : 0;
}
