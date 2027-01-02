import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { PrintTemplateService } from './print-template.service';

@ApiTags('打印模板')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@RequirePerm('receipt:template', 'receipt:template:edit')
@Controller('print-templates')
export class PrintTemplateController {
  constructor(private service: PrintTemplateService) {}

  @Get()
  @ApiOperation({ summary: '打印模板列表（可按单据类型过滤）' })
  list(@Query('code') code?: string) { return this.service.list(code); }

  @Get('active')
  @ApiOperation({ summary: '取某单据类型当前生效模板（打印时调用）' })
  active(@Query('code') code: string) { return this.service.active(code); }

  @Get(':id')
  @ApiOperation({ summary: '打印模板详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post()
  @ApiOperation({ summary: '新建打印模板' })
  create(@Body() body: any) { return this.service.create(body); }

  @RequirePerm('receipt:template:edit')
  @Put(':id')
  @ApiOperation({ summary: '保存打印模板' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @RequirePerm('receipt:template:edit')
  @Delete(':id')
  @ApiOperation({ summary: '删除打印模板' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }

  @RequirePerm('receipt:template:edit')
  @Post(':id/default')
  @ApiOperation({ summary: '设为默认模板' })
  setDefault(@Param('id') id: string) { return this.service.setDefault(Number(id)); }
}
