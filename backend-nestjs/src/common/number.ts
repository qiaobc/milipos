/**
 * 数字与金额的小工具（1.37.0 收口）。
 *
 * 以前全站 `Number(v || 0)` 写了 535 次、两位小数四舍五入各写一份（r2 / round2 / money 共 8 处），
 * 口径不一致就出事：`supply` 那份连 Number 兜底都没有，传 null 直接 NaN；`product` 那份空值返回 null，
 * 换别处的 money 就变成空串，前端 v-if 行为跟着变。
 *
 * 注意：这里只做「展示与统计」用的 Number 运算，账务记账（fin）与抹零（rounding）仍走 Decimal，
 * 不要拿本文件的函数去算应收、应付、库存金额。
 */

/** 数字归一：null / '' / NaN / 非数字一律按 0 */
export const toNum = (v: any): number => Number(v) || 0;

/** 两位小数四舍五入（报表、看板统计口径）；加 EPSILON 是为了 1.005 这类值不被浮点吃掉 */
export const r2 = (v: any): number => Math.round(((Number(v) || 0) + Number.EPSILON) * 100) / 100;

/** 三位小数四舍五入（重量、产能等） */
export const round3 = (v: any): number => Math.round(((Number(v) || 0) + Number.EPSILON) * 1000) / 1000;

/*
 * 这里只留「数字」，不留「金额展示串」。
 * 原因：各模块的金额展示串语义本来就不同（product 转供应商单空值要给 null 让前端 v-if 生效，
 * 次卡走 Decimal 属于账务口径），强行合并会改前端显示行为。要合并得先统一空值语义，留到下一轮。
 * 需要按位四舍五入的调用方，直接用 round3 或在本地写清空值口径。
 */
