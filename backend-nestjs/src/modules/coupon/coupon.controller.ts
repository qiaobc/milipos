import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { CouponService } from './coupon.service';

@ApiTags('优惠券')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('coupons')
export class CouponController {
  constructor(private service: CouponService) {}

  @Get()
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '优惠券模板列表' })
  list(@Query('keyword') keyword?: string, @Query('status') status?: string) {
    return this.service.list(keyword, status);
  }

  @Get('instances')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '券发放明细' })
  instances(@Query() query: any) { return this.service.instances(query); }

  @Get('member/:memberId')
  @ApiOperation({ summary: '会员可用券（收银台使用）' })
  memberCoupons(@Param('memberId') memberId: string) { return this.service.memberCoupons(Number(memberId)); }

  @Get('scope-names')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '适用范围已选 ID 转名称（编辑回显）' })
  scopeNames(@Query('scopeType') scopeType?: string, @Query('ids') ids?: string) {
    return this.service.scopeNames(Number(scopeType), String(ids || ''));
  }

  @Post('preview')
  @ApiOperation({ summary: '收银台试算券能减多少' })
  preview(@Body() body: any) { return this.service.preview(body); }

  @Post()
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '新增优惠券' })
  create(@Body() body: any) { return this.service.create(body); }

  @Put(':id')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '修改优惠券' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @Post(':id/status')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '启用/停用优惠券' })
  setStatus(@Param('id') id: string, @Body() body: { status: number }) {
    return this.service.setStatus(Number(id), Number(body?.status));
  }

  @Post(':id/issue')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '发券（指定会员 / 按会员类别 / 全部会员）' })
  issue(@Param('id') id: string, @Body() body: any) { return this.service.issue(Number(id), body); }

  @Get('codes/lookup')
  @ApiOperation({ summary: '收银台按券号查询（打印券核销第一步）' })
  lookupCode(@Query('code') code?: string, @Query('password') password?: string, @Query('items') items?: string) {
    let list: any[] = [];
    try { list = items ? JSON.parse(items) : []; } catch { list = []; }
    return this.service.lookupByCode(code || '', password ?? null, list);
  }

  @Post('codes/barcodes')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '券面条码（Code128，返回 base64 PNG，打印页内联用）' })
  codeBarcodes(@Body() body: any) { return this.service.codeBarcodes(body?.codes); }

  @Get(':id/codes')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '券码列表' })
  codes(@Param('id') id: string, @Query() query: any) { return this.service.listCodes(Number(id), query); }

  @Post(':id/codes')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '批量生成券号' })
  genCodes(@Param('id') id: string, @Body() body: any) { return this.service.genCodes(Number(id), body); }

  @Post(':id/codes/batch-void')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '整批作废券码' })
  voidBatch(@Param('id') id: string, @Body() body: any) {
    return this.service.voidBatch(Number(id), String(body?.batchNo || ''));
  }

  @Post('codes/:codeId/void')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '作废单张券码' })
  voidCode(@Param('codeId') codeId: string) { return this.service.voidCode(Number(codeId)); }

  @Delete(':id')
  @RequirePerm('member:coupon')
  @ApiOperation({ summary: '删除优惠券' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }
}
