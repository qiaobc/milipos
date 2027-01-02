import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { MemberService } from './member.service';
import { DbService } from '../../infra/db';
import { currentUser } from '../../common/context';
import { BizException, Code } from '../../common/result';
import * as bcrypt from 'bcryptjs';

/**
 * 会员接口：会员档案、等级/分类、储值与充值方案、余额与积分流水、次卡、会员导入导出。
 * 权限点按动作细分（查询/新增/编辑/充值/调账/次卡），充值、调账类接口额外校验管理员二次确认。
 */
@ApiTags('会员')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('members')
export class MemberController {
  constructor(private service: MemberService, private db: DbService) {}

  @Get()
  @ApiOperation({ summary: '会员分页列表' })
  list(
    @Query('keyword') keyword?: string,
    @Query('page') page?: string,
    @Query('size') size?: string,
    @Query('phone') phone?: string,
    // 自定义字段筛选（1.31）：前端把 { 字段编码: 值 } 序列化后放这里；不传则不加条件
    @Query('ext') ext?: string,
  ) {
    return this.service.list(keyword, page ? Number(page) : 1, size ? Number(size) : 20, phone, ext);
  }

  @Get('field-settings')
  @ApiOperation({ summary: '会员设置：必填字段与默认项' })
  fieldSettings() { return this.service.fieldSettings(); }

  @Put('field-settings')
  @RequirePerm('member:setting')
  @ApiOperation({ summary: '保存会员设置' })
  saveFieldSettings(@Body() body: any) { return this.service.saveFieldSettings(body); }

  @Get('identify/:keyword')
  @ApiOperation({ summary: '按手机号/卡号识别会员' })
  identify(@Param('keyword') keyword: string) { return this.service.identify(keyword); }

  // 注意：下面两条必须放在 @Get(':id') 之前，否则 'recharges' / 'recharge-rules' 会被当成会员 id
  @Get('recharge-rules')
  @ApiOperation({ summary: '充值方案列表（门店自建 + 总部通用）' })
  rechargeRules() { return this.service.rechargeRules(); }

  @Post('recharge-rules')
  @RequirePerm('member:recharge:rule')
  @ApiOperation({ summary: '新增/修改充值方案（含储值阶梯、有效时间、适用门店与分类）' })
  saveRechargeRule(@Body() body: any) { return this.service.saveRechargeRule(body); }

  @Post('recharge-rules/:id/status')
  @RequirePerm('member:recharge:rule')
  @ApiOperation({ summary: '充值方案启用/停用' })
  setRechargeRuleStatus(@Param('id') id: string, @Body() body: { status?: number }) {
    return this.service.setRechargeRuleStatus(Number(id), body?.status);
  }

  @Get('recharge-rules/for/:memberId')
  @ApiOperation({ summary: '某会员当前可用的充值方案（按门店/分类/有效期过滤，带本月已用次数）' })
  memberRechargeRules(@Param('memberId') memberId: string) {
    return this.service.memberRechargeRules(Number(memberId));
  }

  @Delete('recharge-rules/:id')
  @RequirePerm('member:recharge:rule')
  @ApiOperation({ summary: '删除充值方案' })
  removeRechargeRule(@Param('id') id: string) { return this.service.removeRechargeRule(Number(id)); }

  @Get('recharges')
  @ApiOperation({ summary: '充值记录（分页 + 合计，交班对账用）' })
  recharges(@Query() q: any) {
    return this.service.recharges({
      keyword: q.keyword, from: q.from, to: q.to, channel: q.channel, page: q.page, size: q.size,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: '会员详情' })
  detail(@Param('id') id: string) { return this.service.detail(Number(id)); }

  @Post()
  @RequirePerm('member:list')
  @ApiOperation({ summary: '新增会员' })
  create(@Body() body: any) { return this.service.create(body); }

  @Put(':id')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '编辑会员档案' })
  update(@Param('id') id: string, @Body() body: any) { return this.service.update(Number(id), body); }

  @Delete(':id')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '删除会员（软删除，有储值余额时拒绝）' })
  remove(@Param('id') id: string) { return this.service.remove(Number(id)); }

  @Post(':id/category')
  @RequirePerm('member:category')
  @ApiOperation({ summary: '设置会员类别' })
  setCategory(@Param('id') id: string, @Body() body: { memberCategoryId?: number }) {
    return this.service.setCategory(Number(id), body.memberCategoryId);
  }

  @Post(':id/recharge')
  @RequirePerm('member:recharge')
  @ApiOperation({ summary: '会员充值（支持赠送金额/赠送积分，后台操作需密码二次确认）' })
  async recharge(
    @Param('id') id: string,
    @Body() body: {
      amount: number; remark?: string; channel?: string; shiftId?: number; externalRechargeNo?: string;
      giftAmount?: number; giftPoints?: number;
      /** 点了充值方案某一档：带方案与档位，服务端按档位取金额并校验有效期/门店/分类/每月次数 */
      ruleId?: number; tierId?: number;
      // 后台人工充值（卡充值页 / 会员列表充值）会带 assertPassword，要求当前登录人的密码；
      // 手机端自助、收银端上报不带这个标记，不校验，避免把别处的正常充值打断
      assertPassword?: boolean; password?: string;
    },
  ) {
    if (body && body.assertPassword) await this.assertRechargePassword(body.password);
    return this.service.recharge(Number(id), Number(body.amount), body.remark, {
      channel: body.channel, shiftId: Number(body.shiftId) || 0,
      externalRechargeNo: body.externalRechargeNo,
      giftAmount: Number(body.giftAmount) || 0, giftPoints: Number(body.giftPoints) || 0,
      ruleId: Number(body.ruleId) || 0, tierId: Number(body.tierId) || 0,
    });
  }

  /** 充值二次确认：校验当前登录人的密码（兼容老库遗留明文密码，与登录、回滚口径一致） */
  private async assertRechargePassword(pwd: any) {
    const p = String(pwd == null ? '' : pwd);
    if (!p) throw new BizException(Code.PARAM_ERROR, '请输入当前登录账号的密码，再确认充值');
    const user: any = currentUser();
    const u = await this.db.one<any>(
      `SELECT password FROM sys_user WHERE id=? AND (is_deleted=0 OR is_deleted IS NULL)`, [user.userId],
    );
    if (!u) throw new BizException(Code.UNAUTHORIZED, '账号已失效，请重新登录');
    const stored = String(u.password || '');
    const ok = stored.startsWith('$2') ? await bcrypt.compare(p, stored) : stored === p;
    if (!ok) throw new BizException(Code.PARAM_ERROR, '密码不正确，充值已取消');
  }

  @Post(':id/taimi-sync')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '同步该会员的太米积分/余额（老接口，只同步太米，保留兼容）' })
  syncTaimi(@Param('id') id: string) { return this.service.syncTaimi(Number(id)); }

  @Post(':id/thirdparty-sync')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '同步该会员在所有第三方积分渠道（太米、鲸有米…）的积分/余额' })
  syncThirdParty(@Param('id') id: string) { return this.service.syncThirdParty(Number(id)); }

  @Post(':id/reset-password')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '重置会员手机端登录密码（不传密码=重置为 123456）' })
  resetPassword(@Param('id') id: string, @Body() body: { password?: string }) {
    return this.service.resetPassword(Number(id), body?.password);
  }

  @Get(':id/ledger')
  @ApiOperation({ summary: '会员储值/积分流水（只增不改，可冲正）' })
  ledger(@Param('id') id: string, @Query() q: any) {
    return this.service.ledger(Number(id), {
      accountType: q.accountType, page: q.page, size: q.size,
    });
  }

  @Post('ledger/:logId/reverse')
  @RequirePerm('member:balance:reverse')
  @ApiOperation({ summary: '冲正一笔会员流水（新写相反数流水，不删不改原流水）' })
  reverseLedger(@Param('logId') logId: string, @Body() body: { reason?: string }) {
    return this.service.reverseLedger(Number(logId), body?.reason ?? '');
  }
}
