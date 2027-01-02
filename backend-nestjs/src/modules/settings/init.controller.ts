import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CodeService } from '../../infra/code';
import { currentStoreId, currentUser } from '../../common/context';
import { BizException, Code } from '../../common/result';

/** 初始化设置（建码规则）：类别 / 商品 / 供应商 / 批发客户 / 会员号 / 会员卡号 */
@ApiTags('系统设置 · 初始化设置')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class InitController {
  constructor(private codes: CodeService) {}

  @Get('init/settings')
  @RequirePerm('system:init')
  @ApiOperation({ summary: '查询初始化设置（编码规则 + 锁定状态）' })
  async get() {
    const config = await this.codes.settings();
    return { config, samples: await this.codes.samples(currentStoreId()) };
  }

  @Put('init/settings')
  @RequirePerm('system:init:save')
  @ApiOperation({ summary: '保存初始化设置（锁定后只能放宽位数、开关自动生成）' })
  async save(@Body() body: any) {
    const user = currentUser();
    const config = await this.codes.saveSettings(body?.config ?? body, user.realName || user.username);
    return { config, samples: await this.codes.samples(currentStoreId()) };
  }

  @Get('init/preview')
  @RequirePerm('system:init')
  @ApiOperation({ summary: '按当前规则推演样号（不改流水）' })
  async preview(
    @Query('kind') kind: any,
    @Query('categoryId') categoryId: any,
    @Query('supplierId') supplierId: any,
    @Query('area') area: any,
    @Query('count') count: any,
  ) {
    const kinds = ['product', 'category', 'supplier', 'customer', 'member_no', 'member_card'];
    if (!kinds.includes(String(kind))) throw new BizException(Code.PARAM_ERROR, '不支持的编码类型');
    const n = Math.min(Math.max(Number(count) || 3, 1), 10);
    const codes = await this.codes.preview(String(kind) as any, {
      categoryId: Number(categoryId || 0),
      supplierId: Number(supplierId || 0),
      area: String(area ?? ''),
      storeId: currentStoreId(),
    }, n);
    return { codes };
  }

  @Post('init/lock')
  @RequirePerm('system:init:unlock')
  @ApiOperation({ summary: '锁定 / 解锁初始化设置' })
  async lock(@Body() body: any) {
    const user = currentUser();
    const locked = body?.locked === undefined ? true : !!body.locked;
    const config = await this.codes.setLocked(locked, user.realName || user.username);
    return { config, samples: await this.codes.samples(currentStoreId()) };
  }
}
