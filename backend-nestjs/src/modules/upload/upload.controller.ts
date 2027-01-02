import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtGuard } from '../../auth/jwt.guard';
import { RequirePerm } from '../../auth/require-perm.decorator';
import { UploadService } from './upload.service';

@ApiTags('上传')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('upload')
export class UploadController {
  constructor(private service: UploadService) {}

  @Post('product-image')
  @RequirePerm('product:edit')
  @ApiOperation({ summary: '商品图片上传（前端裁成 800×800 方图后提交 dataURL）' })
  productImage(@Body() body: any) {
    return this.service.saveImage(body);
  }

  @Post('member-avatar')
  @RequirePerm('member:list')
  @ApiOperation({ summary: '会员照片上传（前端裁成 300×300 方图后提交 dataURL，上限 1MB）' })
  memberAvatar(@Body() body: any) {
    return this.service.saveMemberAvatar(body);
  }
}
