import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BillingModule } from '../billing/billing.module';
import { ProductsModule } from '../products/products.module';
import { PublicRateLimitGuard } from '../common/public-rate-limit.guard';
import { SuperAdminController } from './super-admin.controller';
import { SuperAdminService } from './super-admin.service';

@Module({
  imports: [PrismaModule, BillingModule, ProductsModule],
  controllers: [SuperAdminController],
  providers: [SuperAdminService, PublicRateLimitGuard],
})
export class SuperAdminModule {}
