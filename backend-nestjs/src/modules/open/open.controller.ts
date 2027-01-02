/**
 * 开放接口 · 第一步：五个只读查询（商品 / 库存 / 订单 / 会员 / 门店）。
 *
 * 路径：/api/open/v1/*（全局前缀 api + 这里写的 open/v1）
 * 鉴权：OpenGuard（应用签名），不是 JwtGuard —— 第三方没有员工账号，也不该有。
 * 权限：每个接口用 @OpenApi('xxx.read') 声明所需能力，应用没被授予就 2002。
 *
 * 为什么不新写 SQL：这五张查询的门店权限、状态口径、分页限制在各自 service 里
 * 已经写了很久、也在用；这里只做两件事——把参数透传过去，把结果按「对外能看」裁剪。
 * 裁剪是接口契约的一部分（第三方不该看到我们的成本价、会员余额、身份证），
 * 但裁剪不改变业务口径，所以不碰 service 一行。
 *
 * 关键表：读 product / inventory / sales_order / member / store；
 * 调用留痕由 OpenGuard 写 open_call_log。
 */
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { BizException, Code } from '../../common/result';
import { OpenGuard } from './open.guard';
import { OpenService } from './open.service';
import { OpenApi } from './open.decorator';
import { readOpenHeaders } from './open-sign.util';
import { ProductService } from '../product/product.service';
import { SupplyService } from '../supply/supply.service';
import { OrderService } from '../order/order.service';
import { MemberService } from '../member/member.service';
import { OrganizationService } from '../organization/organization.service';
import { storeScopeIds } from '../../common/context';

/** 对外分页上限：不给第三方「一页拉一万条」的口子，拖垮的是我们自己的库 */
const OPEN_MAX_SIZE = 200;

/**
 * 翻页深度上限：最多允许跳过 5000 行。
 * 这不是「限制客户查自己的数据」——带明确条件（编码 / 单号 / 手机号 / 时间段）的查询，
 * 正常业务几十到几百条就够了；一直 page++ 往下翻、把整张表读完，是爬虫和批量导出的特征。
 * 真要看全量，后台自己的查询和导出没有这道闸，客户随时能用。
 */
const OPEN_MAX_OFFSET = 5000;

/** 取分页参数：page 从 1 起，size 夹在 1..200，并挡住过深翻页 */
function pageOf(q: any): { page: number; size: number } {
  const page = Math.max(1, Number(q?.page) || 1);
  const size = Math.min(OPEN_MAX_SIZE, Math.max(1, Number(q?.size) || 50));
  if ((page - 1) * size > OPEN_MAX_OFFSET) {
    throw new BizException(
      Code.PARAM_ERROR,
      `翻页太深：最多只能跳过 ${OPEN_MAX_OFFSET} 行，请用更精确的条件（商品编码 / 单号 / 会员手机号 / 时间段）缩小范围`,
    );
  }
  return { page, size };
}

/** 手机号脱敏：对外开放的手机号只留前 3 后 4，否则等于把会员通讯录送出去 */
function maskPhone(phone: any): string | undefined {
  const text = String(phone ?? '').trim();
  if (!text) return undefined;
  if (text.length < 7) return text.slice(0, 1) + '****';
  return text.slice(0, 3) + '****' + text.slice(-4);
}

@ApiTags('开放接口')
@Controller('open/v1')
@UseGuards(OpenGuard)
export class OpenController {
  constructor(
    private readonly product: ProductService,
    private readonly supply: SupplyService,
    private readonly order: OrderService,
    private readonly member: MemberService,
    private readonly organization: OrganizationService,
    private readonly open: OpenService,
  ) {}

  /**
   * 出数后回报「这次返回了多少行」，驱动每小时的取数行数上限。
   * 回报失败绝不能把正常查询打挂：行数只是限流依据，丢一次不影响业务，最多少算几行。
   */
  private noteRows(req: any, rows: number) {
    try {
      const appId = readOpenHeaders(req?.headers || {}).appId;
      if (appId) this.open.recordRows(appId, rows);
    } catch (e) {
      // 见上：静默跳过
    }
  }

  /**
   * 商品档案。成本价由 product.vo() 的 hidePrices 决定，开放身份固定带 ['cost']，
   * 所以这里的返回里不会出现 costPrice 字段（不需要在这里再删一次）。
   */
  @Get('products')
  @OpenApi('product.read')
  @ApiOperation({ summary: '开放接口：商品档案分页查询' })
  async products(@Query() q: any, @Req() req: any) {
    const { page, size } = pageOf(q);
    const data: any = await this.product.list({ ...q }, page, size);
    this.noteRows(req, (data?.records || []).length);
    return data;
  }

  /** 库存：数量与可用量对外可以给，成本金额不给（成本价属于经营内参） */
  @Get('stocks')
  @OpenApi('stock.read')
  @ApiOperation({ summary: '开放接口：库存分页查询' })
  async stocks(@Query() q: any, @Req() req: any) {
    const { page, size } = pageOf(q);
    const data: any = await this.supply.listInventory({ ...q }, page, size);
    // 用「拷贝 + delete」而不是解构剔除：解构会留下一个没用到的局部变量，类型门禁会报未使用
    const records = (data?.records || []).map((r: any) => {
      const copy = { ...r };
      delete copy.costPrice;
      return copy;
    });
    this.noteRows(req, records.length);
    return { ...data, records };
  }

  /**
   * 销售订单（含明细）。明细里本来就没有成本价（order.toVO 只给售价与优惠），
   * 所以这里直接复用，不做二次裁剪。
   */
  @Get('orders')
  @OpenApi('order.read')
  @ApiOperation({ summary: '开放接口：销售订单分页查询（含明细）' })
  async orders(@Query() q: any, @Req() req: any) {
    const { page, size } = pageOf(q);
    const data: any = await this.order.list({ ...q }, page, size);
    this.noteRows(req, (data?.records || []).length);
    return data;
  }

  /**
   * 会员档案。给「认出这个人 + 记积分 + 看还剩多少钱」需要的字段。
   * 余额是用户 2026-12-28 明确要求下发的：外卖核销会员权益、第三方小程序买单都要看余额。
   * 给 balance（储值余额）与 giftBalance（赠送余额）两列 —— 收银台扣款是按这两列各扣一部分，
   * 只给 balance 会让第三方算出的"还能花多少"偏小，跟顾客在店里看到的对不上。
   * 押金 deposit、累计消费 totalConsumption、身份证 idCard、邮箱 email 仍不下发：押金是能退的钱、
   * 累计消费是经营数据，都不属于"这个顾客还能花多少"的范畴。
   * 手机号脱敏后给（第三方做会员识别够用，拿不到完整号码）。
   */
  @Get('members')
  @OpenApi('member.read')
  @ApiOperation({ summary: '开放接口：会员档案分页查询（含余额，手机号脱敏）' })
  async members(@Query() q: any, @Req() req: any) {
    const { page, size } = pageOf(q);
    const data: any = await this.member.list(
      q?.keyword ? String(q.keyword) : undefined,
      page,
      size,
      q?.phone ? String(q.phone) : undefined,
      q?.ext ? String(q.ext) : undefined,
    );
    const records = (data?.records || []).map((m: any) => ({
      id: m.id,
      name: m.name,
      phone: maskPhone(m.phone),
      cardNo: m.cardNo,
      memberNo: m.memberNo,
      levelId: m.levelId,
      points: m.points,
      // 金额统一转 number 并保留两位小数的口径由调用方决定，这里只保证不是字符串
      balance: Number(m.balance || 0),
      giftBalance: Number(m.giftBalance || 0),
      status: m.status,
      joinDate: m.joinDate,
      expireDate: m.expireDate,
      storeId: m.storeId,
    }));
    this.noteRows(req, records.length);
    return { total: data?.total ?? 0, page: data?.page ?? page, size: data?.size ?? size, records };
  }

  /**
   * 门店档案。只给 id/编码/名称/类型：内部字段（负责人、配送周期、单据前缀）不对外。
   * 授权了部分门店的应用只看到自己那几家 —— storeScopeIds() 返回 null 表示不限制。
   */
  @Get('stores')
  @OpenApi('store.read')
  @ApiOperation({ summary: '开放接口：门店档案查询（按授权范围）' })
  async stores(@Query() q: any, @Req() req: any) {
    const { page, size } = pageOf(q);
    const data: any = await this.organization.listStores({ ...q, page, size });
    const scope = storeScopeIds();
    const records = (data?.records || [])
      .filter((s: any) => !scope || scope.includes(Number(s.id)))
      .map((s: any) => ({
        id: Number(s.id),
        code: s.code,
        name: s.name || s.displayName || '',
        type: s.type,
        typeText: s.typeText,
      }));
    this.noteRows(req, records.length);
    return { total: records.length, page, size, records };
  }
}
