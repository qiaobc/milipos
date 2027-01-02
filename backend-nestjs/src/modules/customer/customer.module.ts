import { Module } from '@nestjs/common';
import { CustomerController } from './customer.controller';
import { CustomerService } from './customer.service';
import { CustomerGuard } from './customer.guard';
import { PaymentModule } from '../payment/payment.module';

@Module({
  imports: [PaymentModule],
  controllers: [CustomerController],
  providers: [CustomerService, CustomerGuard],
})
export class CustomerModule {}
