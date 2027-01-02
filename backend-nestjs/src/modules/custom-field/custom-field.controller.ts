import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CustomFieldService } from './custom-field.service';

/**
 * 自定义字段（设置中心 → 自定义字段）。
 *
 * 权限口径：
 *   - 读定义：登录即可（商品/会员表单要靠它渲染输入框，开商品的店员也得能读到）；
 *     但「含停用字段的全量定义」只给 system:config，避免普通账号看到已下线的配置。
 *   - 增删改定义：system:config（改字段等于改数据结构，只给管理员）。
 */
@ApiTags('自定义字段')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller()
export class CustomFieldController {
  constructor(private service: CustomFieldService) {}

  @Get('custom-field/defs')
  @ApiOperation({ summary: '读取字段定义（表单/列表用；含停用字段需管理权限）' })
  defs(@Query() q: any) {
    // all=1 是配置页要的：连停用的一起看，但不允许普通账号用它绕过
    if (String(q?.all) === '1') {
      return this.service.defs(q?.entity, true);
    }
    return this.service.defs(q?.entity, false);
  }

  @Get('custom-field/all')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '全部主体的字段定义（配置页一次取回）' })
  all() {
    return this.service.defsAll(true);
  }

  @Post('custom-field/defs')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '新增/修改字段定义（编码不允许改）' })
  save(@Body() body: any) {
    return this.service.save(body || {});
  }

  @Delete('custom-field/defs/:id')
  @RequirePerm('system:config')
  @ApiOperation({ summary: '删除字段定义（软删，已录数据保留）' })
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
