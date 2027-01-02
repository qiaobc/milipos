import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ProductRulesService } from '../../infra/product-rules';
import { DbService } from '../../infra/db';
import { currentStoreId } from '../../common/context';
import { readRoundingRule, roundingModeText, roundingThreshold } from '../../common/rounding';

@ApiTags('商品档案 · 商品设置')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class SettingsController {
  constructor(private rules: ProductRulesService, private db: DbService) {}

  @Get('product-settings')
  @ApiOperation({ summary: '查询商品设置（规则项 + 当前值）' })
  get() { return this.rules.describe(); }

  @Put('product-settings')
  @RequirePerm('product:setting')
  @ApiOperation({ summary: '保存商品设置，立即生效' })
  save(@Body() body: any) { return this.rules.save(body); }

  @Get('settings/rounding')
  @ApiOperation({ summary: '抹零（四舍五入）规则：收银台按它算应付，登录即可读' })
  async rounding() {
    const rule = await readRoundingRule(this.db as any, currentStoreId());
    return {
      ...rule,
      threshold: Number(roundingThreshold(rule).toFixed(2)),
      text: roundingModeText(rule),
      // 参与抹零的收款通道（默认只有现金）：扫码/储值等通道实收，不取整
      applyMethods: rule.applyMethods,
    };
  }
}
