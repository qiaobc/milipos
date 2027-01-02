import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { ProductTransferService } from './product-transfer.service';

@ApiTags('商品管理 · 商品转供应商单')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('product-supplier-transfers')
export class ProductTransferController {
  constructor(private service: ProductTransferService) {}

  @Get()
  @RequirePerm('product:transfer')
  @ApiOperation({ summary: '转供应商单列表（分页）' })
  list(@Query() q: any) {
    return this.service.list(q, q.page ? Number(q.page) : 1, q.size ? Math.min(Number(q.size), 200) : 20);
  }

  // 必须排在 @Get(':id') 之前，否则会被当成单据 id
  @Get('product-options')
  @RequirePerm('product:transfer')
  @ApiOperation({ summary: '可选商品（带库存，供多选）' })
  productOptions(@Query() q: any) {
    return this.service.productOptions(q, q.page ? Number(q.page) : 1, q.size ? Math.min(Number(q.size), 200) : 50);
  }

  @Get(':id')
  @RequirePerm('product:transfer')
  @ApiOperation({ summary: '转供应商单详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post()
  @RequirePerm('product:transfer:edit')
  @ApiOperation({ summary: '新增转供应商单（草稿，不动商品）' })
  create(@Body() body: any) { return this.service.save(body); }

  @Put(':id')
  @RequirePerm('product:transfer:edit')
  @ApiOperation({ summary: '修改转供应商单（仅待审核）' })
  update(@Param('id') id: string, @Body() body: any) {
    return this.service.save({ ...(body || {}), id: Number(id) });
  }

  @Delete(':id')
  @RequirePerm('product:transfer:edit')
  @ApiOperation({ summary: '删除转供应商单（已生效不能删）' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }

  @Post(':id/audit')
  @RequirePerm('product:transfer:audit')
  @ApiOperation({ summary: '审核生效：把商品档案的供应商换成新供应商' })
  audit(@Param('id') id: string) { return this.service.audit(Number(id)); }
}
