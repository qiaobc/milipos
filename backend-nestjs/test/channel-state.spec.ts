/**
 * 通道查询结果语义归一（1.35.1）单测。
 *
 * 这个函数决定收银台等不等、后台算不算「顾客取消」，是关键口径，不靠手感：
 * - 「等待用户支付」里也有「支付」，判序必须先 PAYING 再 CANCELLED/FAILED；
 * - 微信的 NOTPAY（未支付）不能被当成「查无此单」；
 * - 顾客点「取消支付」后通道给的是关闭态（CLOSED / 取消 / 撤销 / 超时未支付），要能认出来。
 */
import { classifyChannelState } from '../src/common/channel';

describe('classifyChannelState 通道状态语义归一', () => {
  it('顾客取消 / 订单关闭类，一律判成 CANCELLED', () => {
    expect(classifyChannelState({ transStat: 'CLOSED' })).toBe('CANCELLED');
    expect(classifyChannelState({ transStat: 'CANCELLED' })).toBe('CANCELLED');
    expect(classifyChannelState({ transStat: 'CANCEL' })).toBe('CANCELLED');
    expect(classifyChannelState({ transStat: 'REVOKED' })).toBe('CANCELLED');
    expect(classifyChannelState({ returnCode: 'ORDERCLOSED' })).toBe('CANCELLED');
    // 真实文案（巨彩/微信都会这么写）
    expect(classifyChannelState({ returnMsg: '用户取消支付' })).toBe('CANCELLED');
    expect(classifyChannelState({ returnMsg: '订单已关闭' })).toBe('CANCELLED');
    expect(classifyChannelState({ returnMsg: '支付超时，订单已关闭' })).toBe('CANCELLED');
    expect(classifyChannelState({ message: '交易已撤销' })).toBe('CANCELLED');
    expect(classifyChannelState({ status: 'EXPIRED' })).toBe('CANCELLED');
  });

  it('还在等顾客输密码时判 PAYING，不能抢成取消或失败', () => {
    expect(classifyChannelState({ returnCode: 'USERPAYING' })).toBe('PAYING');
    expect(classifyChannelState({ transStat: 'PAYING' })).toBe('PAYING');
    expect(classifyChannelState({ returnMsg: '等待用户支付' })).toBe('PAYING');
    expect(classifyChannelState({ returnMsg: '用户支付中，请稍候' })).toBe('PAYING');
    expect(classifyChannelState({ returnMsg: '等待顾客输入密码' })).toBe('PAYING');
  });

  it('查无此单判 NOTFOUND，但微信的 NOTPAY（未支付）不能算查无此单', () => {
    expect(classifyChannelState({ returnCode: 'ORDER_NOT_EXIST' })).toBe('NOTFOUND');
    expect(classifyChannelState({ returnMsg: '订单不存在' })).toBe('NOTFOUND');
    expect(classifyChannelState({ returnMsg: '未找到该订单' })).toBe('NOTFOUND');
    expect(classifyChannelState({ transStat: 'NOTPAY' })).toBe('');
  });

  it('通道明确失败判 FAILED', () => {
    expect(classifyChannelState({ returnCode: 'FAIL' })).toBe('FAILED');
    expect(classifyChannelState({ returnMsg: '余额不足' })).toBe('FAILED');
    expect(classifyChannelState({ returnMsg: '该卡不支持此交易' })).toBe('FAILED');
    expect(classifyChannelState({ status: 'REJECTED' })).toBe('FAILED');
  });

  it('看不出来就返回空，不硬猜', () => {
    expect(classifyChannelState({})).toBe('');
    expect(classifyChannelState({ transStat: 'SUCCESS' })).toBe('');
    expect(classifyChannelState({ returnCode: '000000' })).toBe('');
    expect(classifyChannelState({ status: 1 })).toBe('');
  });
});
