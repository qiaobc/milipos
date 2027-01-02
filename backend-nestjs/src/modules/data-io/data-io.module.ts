import { Module } from '@nestjs/common';
import { DataIoController } from './data-io.controller';
import { DataIoService } from './data-io.service';

@Module({
  controllers: [DataIoController],
  providers: [DataIoService],
  exports: [DataIoService],
})
export class DataIoModule {}
