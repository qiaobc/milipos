import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { FusionConfigService } from './fusion-config.service';
import { FusionPosService } from './fusion-pos.service';

/**
 * 融合POS 后台：配置 program_id/密钥/通道/开关，代调平台的建档、授权、设备接口，
 * 另附本机订单/退款台账。全部要求登录 + pos:settings 权限。
 */
@ApiTags('融合POS · 后台配置与建档')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('fusion/admin')
export class FusionPosAdminController {
  constructor(private cfg: FusionConfigService, private svc: FusionPosService) {}

  @Get('config')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '读取融合POS配置（密钥打码）' })
  async config() {
    return this.cfg.mask(await this.cfg.get(true));
  }

  @Put('config')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '保存融合POS配置（密钥留空表示不改）' })
  async save(@Body() body: any) {
    const cur = await this.cfg.get(true);
    const patch: any = {};
    for (const k of ['program_id', 'agent_id', 'brand_id', 'api_base', 'pay_channel', 'mode']) {
      if (body[k] !== undefined) patch[k] = String(body[k]).trim();
    }
    if (body.enabled !== undefined) patch.enabled = Number(body.enabled) === 1 ? 1 : 0;
    // 密钥只写不读：前端留空 = 保持原值
    if (body.app_secret !== undefined && String(body.app_secret).trim()) patch.app_secret = String(body.app_secret).trim();
    const next = await this.cfg.save({ ...cur, ...patch });
    return this.cfg.mask(next);
  }

  @Get('selfcheck')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '加签自检 + 对外接口地址清单' })
  selfcheck() {
    return this.svc.selfCheck();
  }

  @Post('provision')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '建档：initFusionPosDeviceMerchant（平台接口）' })
  provision(@Body() body: any) {
    return this.svc.provision(body || {});
  }

  @Post('authorize')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '发起授权：shopBindApp' })
  authorize(@Body() body: any) {
    return this.svc.authorize(body || {});
  }

  @Get('bind-state')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '查询授权：queryShopBindState' })
  bindState(@Query('shop_id') shopId: string) {
    return this.svc.bindState(shopId);
  }

  @Post('device')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '创建设备取激活码：initFusionPosDeviceBind' })
  deviceCreate(@Body() body: any) {
    return this.svc.deviceCreate(body || {});
  }

  @Get('device')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '查询设备：FusionPosDeviceQuery' })
  deviceQuery(@Query('shop_id') shopId: string, @Query('short_key') shortKey: string) {
    return this.svc.deviceQuery(shopId, shortKey);
  }

  @Post('device/unbind')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '解绑设备：FusionPosDeviceUnbind' })
  deviceUnbind(@Body() body: any) {
    return this.svc.deviceUnbind(body || {});
  }

  @Post('device/delete')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '删除激活码：FusionPosDeviceDelete' })
  deviceDelete(@Body() body: any) {
    return this.svc.deviceDelete(body || {});
  }

  @Post('device/update')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '更新设备：FusionPosDeviceUpdate' })
  deviceUpdate(@Body() body: any) {
    return this.svc.deviceUpdate(body || {});
  }

  @Get('orders')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '融合POS收款台账' })
  orders(@Query() q: any) {
    return this.svc.listOrders(q || {});
  }

  @Get('refunds')
  @RequirePerm('pos:settings')
  @ApiOperation({ summary: '融合POS退款台账' })
  refunds(@Query() q: any) {
    return this.svc.listRefunds(q || {});
  }
}
