import { Module } from '@nestjs/common';
import { MemberCompatController } from './member-compat.controller';
import { MemberCompatService } from './member-compat.service';
import { MemberModule } from '../member/member.module';

@Module({
  imports: [MemberModule],
  controllers: [MemberCompatController],
  providers: [MemberCompatService],
})
export class MemberCompatModule {}
