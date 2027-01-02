/**
 * 开放接口 · 后台管理（系统设置 → 开放接口）。
 *
 * 与 open.controller.ts 的区别先分清，别混：
 *   本文件是「我们自己人」用的管理接口，走 JwtGuard + system:config，
 *   挂在 /api/open-admin/*；open.controller.ts 才是对第三方的 /api/open/v1/*。
 *   两边共用 module，但鉴权体系完全不同，也没有任何接口互相调用。
 *
 * 权限：复用 system:config（与设置中心、系统升级、自定义字段同级），
 * 不新增权限码 —— 权限码是数据库里角色勾选出来的，新增一个码要动权限数据，
 * 而这个页面跟「改系统设置」的危险程度是一个量级。
 *
 * 关键表：open_app（增删改查）、open_call_log（只读分页）。
 */
import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { OpenService, OPEN_RATE_PER_SEC_DEFAULT, OPEN_ROWS_PER_HOUR_DEFAULT } from './open.service';
import { TakeawayService } from './takeaway.service';

/**
 * 第一步对外开放的能力清单（前端勾选框与后端校验共用这一份，避免两边写得不一样）。
 * 加新接口时在这里补一行：code 要和 open.controller.ts 里 @OpenApi('xxx') 完全一致。
 * bucket：这个能力走哪个限流桶。read=查询类共用一桶；write=外卖收单单独一桶，
 * 平台推单高峰不会被同应用的商品/订单查询把额度吃掉。
 */
export const OPEN_SCOPES: Array<{ code: string; name: string; bucket: 'read' | 'write' }> = [
  { code: 'product.read', name: '商品档案查询', bucket: 'read' },
  { code: 'stock.read', name: '库存查询', bucket: 'read' },
  { code: 'order.read', name: '销售订单查询', bucket: 'read' },
  { code: 'member.read', name: '会员档案查询（含余额）', bucket: 'read' },
  { code: 'store.read', name: '门店档案查询', bucket: 'read' },
  { code: 'order.write', name: '外卖收单（会真的开单收款）', bucket: 'write' },
];

@ApiTags('开放接口管理')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('open-admin')
export class OpenAdminController {
  constructor(private readonly service: OpenService, private readonly takeaway: TakeawayService) {}

  @Get('scopes')
  @ApiOperation({ summary: '可选能力清单（页面勾选用）' })
  scopes() {
    return {
      records: OPEN_SCOPES,
      // 限流默认值由后端下发，页面「新增应用」直接用它预填：
      // 前端再写一份 1.2 / 30000，早晚出现「页面显示的和后端实际生效的对不上」。
      defaults: { ratePerMin: 120, ratePerSec: OPEN_RATE_PER_SEC_DEFAULT, rowsPerHour: OPEN_ROWS_PER_HOUR_DEFAULT },
    };
  }

  @Get('apps')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '应用列表' })
  apps(@Query() q: any) {
    return this.service.listApps(q);
  }

  @Get('apps/:id')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '应用详情（编辑回显，不含密钥）' })
  app(@Param('id') id: string) {
    return this.service.getApp(Number(id));
  }

  @Post('apps')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '新增应用（密钥明文只返回这一次）' })
  create(@Body() body: any) {
    return this.service.createApp(body);
  }

  @Put('apps/:id')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '编辑应用（不能改 app_id）' })
  update(@Param('id') id: string, @Body() body: any) {
    return this.service.updateApp(Number(id), body);
  }

  @Post('apps/:id/status')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '启用 / 停用' })
  status(@Param('id') id: string, @Body() body: any) {
    return this.service.setStatus(Number(id), Number(body?.status));
  }

  @Post('apps/:id/secret')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '重置密钥（新密钥明文只返回这一次）' })
  resetSecret(@Param('id') id: string) {
    return this.service.resetSecret(Number(id));
  }

  @Post('apps/:id/remove')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '删除应用（必须已停用）' })
  remove(@Param('id') id: string) {
    return this.service.removeApp(Number(id));
  }

  @Get('logs')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '调用日志分页' })
  logs(@Query() q: any) {
    return this.service.listLogs(q);
  }

  // ===== 外卖对接（1.43.0）=====
  // 三组东西：接单记录（含待处理/失败）、菜品映射（条码对不上时人工配）、待处理单重试。

  @Get('takeaway/orders')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '外卖接单记录（可按平台/状态/单号/日期筛）' })
  takeawayOrders(@Query() q: any) {
    return this.takeaway.listRecords(q, Math.max(1, Number(q?.page) || 1), Math.min(200, Math.max(1, Number(q?.size) || 20)));
  }

  @Get('takeaway/maps')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '外卖菜品映射列表' })
  takeawayMaps(@Query() q: any) {
    return this.takeaway.listItemMaps(q, Math.max(1, Number(q?.page) || 1), Math.min(200, Math.max(1, Number(q?.size) || 20)));
  }

  @Post('takeaway/maps')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '新增/修改菜品映射（平台菜品码 → 本地商品）' })
  saveTakeawayMap(@Body() body: any) {
    return this.takeaway.saveItemMap(body);
  }

  @Post('takeaway/maps/:id/remove')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '删除菜品映射' })
  removeTakeawayMap(@Param('id') id: string) {
    return this.takeaway.removeItemMap(Number(id));
  }

  @Post('takeaway/orders/:id/retry')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '待处理单重试（映射配好后用，按留档的原始报文重推）' })
  retryTakeawayOrder(@Param('id') id: string, @Body() body: any) {
    return this.takeaway.retryRecord(Number(id), String(body?.appId || ''));
  }
}
