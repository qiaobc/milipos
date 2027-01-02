import { Module } from '@nestjs/common';
import { TimesCardService } from './timescard.service';
import { TimesCardController } from './timescard.controller';

@Module({
  controllers: [TimesCardController],
  providers: [TimesCardService],
  exports: [TimesCardService],
})
export class TimesCardModule {}
