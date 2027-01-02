import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { DataIoService } from './data-io.service';

@ApiTags('导入导出')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('data-io')
export class DataIoController {
  constructor(private svc: DataIoService) {}

  @Get('types')
  @ApiOperation({ summary: '支持导入导出的模块与字段说明' })
  types() {
    return this.svc.listTypes();
  }

  @Get(':type/template')
  @ApiOperation({ summary: '下载 CSV 导入模板（只有表头）' })
  async template(@Param('type') type: string, @Res() res: any) {
    const f = this.svc.template(type);
    this.sendCsv(res, f.filename, f.content);
  }

  @Get(':type/export')
  @ApiOperation({ summary: '导出全部数据为 CSV（按当前门店与筛选条件）' })
  async exportData(@Param('type') type: string, @Query() q: any, @Res() res: any) {
    const f = await this.svc.exportData(type, q);
    this.sendCsv(res, f.filename, f.content);
  }

  @Post(':type/check')
  @RequirePerm('product:list', 'member:list', 'order:list')
  @ApiOperation({ summary: '导入前校验：返回有效行数与逐行错误' })
  check(@Param('type') type: string, @Body() body: { content?: string }) {
    return this.svc.check(type, body?.content || '');
  }

  @Post(':type/import')
  @RequirePerm('product:list', 'member:list', 'order:list')
  @ApiOperation({ summary: '执行导入（存在则更新，不存在则新增）' })
  importData(@Param('type') type: string, @Body() body: { content?: string }) {
    return this.svc.importData(type, body?.content || '');
  }

  private sendCsv(res: any, filename: string, content: string) {
    const encoded = encodeURIComponent(filename);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    );
    res.send(content);
  }
}
