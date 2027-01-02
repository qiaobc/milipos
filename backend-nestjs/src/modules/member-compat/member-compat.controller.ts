import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { MemberCompatService } from './member-compat.service';

/**
 * Windows 收银台会员兼容入口（老 ERP 路径 /api/member/*）。
 * 收银台 .exe 不用改一行代码，指过来就能识别会员、充值、看流水。
 */
@ApiTags('收银台会员兼容层')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('member')
export class MemberCompatController {
  constructor(private service: MemberCompatService) {}

  @Get('search')
  @ApiOperation({ summary: '会员检索（手机号/卡号/会员号/姓名）' })
  search(@Query('kw') kw: string) {
    return this.service.search(kw);
  }

  @Get('lookup')
  @ApiOperation({ summary: '会员全量权益' })
  lookup(@Query('member_id') memberId: string) {
    return this.service.lookup(Number(memberId));
  }

  @Post('quick')
  @RequirePerm('pos:member:query', 'pos:sell')
  @ApiOperation({ summary: '收银台快速开卡' })
  quick(@Body() body: any) {
    return this.service.quick(body);
  }

  @Post('recharge')
  @RequirePerm('pos:member:recharge', 'pos:sell')
  @ApiOperation({ summary: '收银台会员充值' })
  recharge(@Body() body: any) {
    return this.service.recharge(body);
  }

  @Get('wallet-logs')
  @ApiOperation({ summary: '会员储值流水（ERP 口径）' })
  walletLogs(
    @Query('member_id') memberId: string,
    @Query('page') page: string,
    @Query('page_size') pageSize: string,
  ) {
    return this.service.walletLogs(Number(memberId), Number(page) || 1, Number(pageSize) || 50);
  }
}
