import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';

/**
 * 装机检测（v1.0.13，Windows 收银台「连接后台」里的「检测连接」按钮）。
 *
 * 为什么单独开一个**免登录**接口：
 *   这个按钮必须在"还没有令牌、也没有账号密码"的时候就能用 —— 它就是用来决定
 *   "这台机该连哪儿"的。所以不能挂在 JwtGuard 后面。
 *
 * 只暴露两样东西：门店编号存不存在、门店叫什么。不返回任何金额/会员/员工数据，
 * 装机器摆在柜台上被人点到也拿不到业务信息。
 *
 * ⚠️ 老后台没有这个路由会返回 404；客户端那边已兜底成"只测地址可达"，不会卡住装机。
 */
@ApiTags('收银台装机')
@Controller('pos/setup')
export class PosSetupController {
  constructor(private db: DbService) {}

  @Get('probe')
  @ApiOperation({ summary: '装机检测：后台可达 + 门店编号校验（免登录）' })
  async probe(@Query('store_code') storeCode: string) {
    const code = String(storeCode ?? '').trim();
    if (!code) throw new BizException(Code.PARAM_ERROR, '请填门店编号（后台「门店档案」里的编码，如 001）');

    const row = await this.db.one<any>(
      `SELECT id, code, name, type, status
         FROM store
        WHERE company_id = 1 AND is_deleted = 0 AND UPPER(code) = UPPER(?)
        LIMIT 1`,
      [code],
    );

    if (!row) throw new BizException(Code.PARAM_ERROR, `门店编号 ${code} 不存在：请到后台「门店档案」核对编码`);

    const status = Number(row.status);
    if (status !== 1) throw new BizException(Code.PARAM_ERROR, `门店「${row.name}」已停用，请先在后台启用`);

    // 出货仓库：优先该门店的默认仓（is_default=1），没有再退到该门店任意一款仓。
    // 收银台必须按门店仓出入库，否则门店销售会扣到总部中心仓上、门店库存不动（2026-12-18 修）。
    const wh = await this.db.one<any>(
      `SELECT id, code, name FROM warehouse
        WHERE store_id=? AND is_deleted=0
        ORDER BY is_default DESC, id ASC LIMIT 1`,
      [Number(row.id)],
    ).catch(() => null);

    return {
      store_id: Number(row.id),
      store_code: String(row.code ?? ''),
      store_name: String(row.name ?? ''),
      store_type: Number(row.type ?? 0),
      warehouse_id: Number(wh?.id ?? 0),
      warehouse_code: String(wh?.code ?? ''),
      warehouse_name: String(wh?.name ?? ''),
      server_time: new Date().toISOString(),
    };
  }
}
