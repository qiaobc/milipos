import { Module } from '@nestjs/common';
import { GiftCardService } from './gift-card.service';
import { GiftCardController } from './gift-card.controller';
import { MemberModule } from '../member/member.module';
import { SystemModule } from '../system/system.module';

@Module({
  imports: [MemberModule, SystemModule],
  controllers: [GiftCardController],
  providers: [GiftCardService],
  exports: [GiftCardService],
})
export class GiftCardModule {}
