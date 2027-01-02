import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { MemberCategoryService } from './member-category.service';

@ApiTags('会员类别')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('member-categories')
export class MemberCategoryController {
  constructor(private service: MemberCategoryService) {}

  @Get()
  @RequirePerm('member:category')
  @ApiOperation({ summary: '会员类别列表' })
  list(@Query('keyword') keyword?: string) { return this.service.list(keyword); }

  @Post()
  @RequirePerm('member:category')
  @ApiOperation({ summary: '新增会员类别' })
  create(@Body() body: any) { return this.service.create(body); }

  @Put(':id')
  @RequirePerm('member:category')
  @ApiOperation({ summary: '修改会员类别' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @Post(':id/status')
  @RequirePerm('member:category')
  @ApiOperation({ summary: '启用/停用会员类别' })
  setStatus(@Param('id') id: string, @Body() body: any) {
    return this.service.setStatus(Number(id), Number(body?.status) === 1 ? 1 : 0);
  }

  @Delete(':id')
  @RequirePerm('member:category')
  @ApiOperation({ summary: '删除会员类别' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }
}
