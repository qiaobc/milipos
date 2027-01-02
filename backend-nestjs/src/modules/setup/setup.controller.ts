import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SetupService } from './setup.service';

/**
 * 首次使用初始化（公开接口，不要加 @UseGuards(JwtGuard)）：
 * 这时候系统里还没有可用的管理员账号，加了守卫只会把向导本身挡在外面。
 * 能做的限制都已经在 Service 里：只能成功一次、并发只放一个人、参数严格校验。
 */
@ApiTags('系统')
@Controller('setup')
export class SetupController {
  constructor(private setup: SetupService) {}

  @Get('status')
  @ApiOperation({ summary: '是否需要首次初始化（含软件名称，登录页未登录时也取这个）' })
  status() {
    return this.setup.status();
  }

  @Post('init')
  @ApiOperation({ summary: '提交首次初始化：软件名称 + 管理员账号密码（仅一次）' })
  init(
    @Body()
    body: {
      systemName?: string;
      username?: string;
      password?: string;
      confirmPassword?: string;
      storeName?: string;
    },
  ) {
    return this.setup.init(body || {});
  }
}
