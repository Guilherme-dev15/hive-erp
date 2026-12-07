import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { BillingActionType, SetupRequestStatus, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BillingCatalogService, formatPriceBRL } from './billing-catalog.service';
import { SubscriptionService, evaluateSubscriptionAccess } from './subscription.service';
import { CreateCheckoutIntentDto } from './dto/create-checkout-intent.dto';
import { CreateSetupRequestDto } from './dto/create-setup-request.dto';
import { BillingWebhookDto, GatewayWebhookEvent } from './dto/billing-webhook.dto';
import { BillingCheckoutIntentResult, ProductSetupRequestSummary } from './billing.types';
import { AsaasChargeResult, AsaasService, cleanAndValidateCpfCnpj } from './asaas.service';
import { generateStaticPixBrCode } from './pix-brcode.util';

export interface BillingWebhookProcessResult {
  success: boolean;
  idempotent?: boolean;
  ignored?: boolean;
  activated?: boolean;
  extendedDays?: number;
  periodEnd?: Date | null;
  billingEventId?: string;
  flagged?: boolean;
  processed?: boolean;
  canceled?: boolean;
  event?: string;
  unhandledEvent?: string;
  message?: string;
  eventId?: string;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogService: BillingCatalogService,
    private readonly subscriptionService: SubscriptionService,
    @Optional() private readonly asaasService?: AsaasService,
  ) {}

  private generateReferenceCode(prefix = 'HIVE'): string {
    const now = new Date();
    const dateStamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
    const token = randomBytes(3).toString('hex').toUpperCase();
    return `${prefix}-${dateStamp}-${token}`;
  }

  private buildWhatsappMessage(params: {
    storeName: string;
    slug: string | null;
    email: string;
    referenceCode: string;
    includeMonthlyPlan: boolean;
    monthlyPlanPriceCents: number;
    batchLabel?: string;
    setupPriceCents?: number;
    includeGatewayAddon?: boolean;
    gatewayAddonPriceCents?: number;
    totalPriceCents: number;
    contactPhone?: string | null;
    sourceDescription?: string | null;
  }): string {
    const lines: string[] = [
      `Olá! Gostaria de confirmar a solicitação no HiveERP:`,
      `• Loja: ${params.storeName}${params.slug ? ` (${params.slug})` : ''}`,
      `• E-mail da conta: ${params.email}`,
      `• Código de referência: ${params.referenceCode}`,
    ];

    if (params.includeMonthlyPlan) {
      lines.push(
        `• Plano: ${this.catalogService.getMonthlyPlanName()} (${formatPriceBRL(params.monthlyPlanPriceCents)})`,
      );
    }

    if (params.batchLabel && params.setupPriceCents !== undefined) {
      lines.push(
        `• Implantação VIP / Cadastro de Catálogo: ${params.batchLabel} (${formatPriceBRL(params.setupPriceCents)})`,
      );
    }

    if (params.includeGatewayAddon && params.gatewayAddonPriceCents !== undefined) {
      lines.push(
        `• Módulo Checkout Online / Gateway no Catálogo: Pix Automático + Cartão (${formatPriceBRL(params.gatewayAddonPriceCents)})`,
      );
    }

    lines.push(`• Valor total Pix: ${formatPriceBRL(params.totalPriceCents)}`);

    if (params.contactPhone) {
      lines.push(`• WhatsApp de contato: ${params.contactPhone}`);
    }
    if (params.sourceDescription) {
      lines.push(`• Observações / Origem do catálogo: ${params.sourceDescription}`);
    }

    return lines.join('\n');
  }

  async getStatus(userId: string, isSuperAdmin = false) {
    const subRecord = await this.subscriptionService.ensureForUser(userId, isSuperAdmin);
    const subscription = evaluateSubscriptionAccess(subRecord);
    const catalog = this.catalogService.getCatalog();

    const [setupRequests, recentBillingEvents, config] = await Promise.all([
      this.prisma.productSetupRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.billingEvent.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.config?.findUnique
        ? this.prisma.config.findUnique({
            where: { userId },
            select: { cnpjEmitente: true },
          })
        : Promise.resolve(null),
    ]);

    return {
      subscription,
      catalog,
      setupRequests,
      recentBillingEvents,
      payerDocument: config?.cnpjEmitente ?? null,
    };
  }

  private async maybePersistPayerDocument(
    userId: string,
    hasConfig: boolean,
    currentDoc: string | null | undefined,
    validatedDoc: string,
  ): Promise<void> {
    if (!hasConfig || currentDoc?.trim()) return;
    try {
      await this.prisma.config.update({
        where: { userId },
        data: { cnpjEmitente: validatedDoc },
      });
    } catch {
      // Não impede geração da cobrança se o schema ou mock não suportar atualização paralela
    }
  }

  private buildManualPixCopyPaste(
    pix: ReturnType<BillingCatalogService['getPixConfig']>,
    totalPriceCents: number,
    referenceCode: string,
  ): string | null {
    if (!pix.configured || !pix.key) return null;
    return generateStaticPixBrCode({
      key: pix.key,
      merchantName: pix.beneficiary || 'HIVE ERP',
      amountCents: totalPriceCents,
      txid: referenceCode,
    });
  }

  async createCheckoutIntent(
    userId: string,
    dto: CreateCheckoutIntentDto,
    isSuperAdmin = false,
  ): Promise<BillingCheckoutIntentResult> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { config: true },
    });

    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    await this.subscriptionService.ensureForUser(userId, isSuperAdmin);

    const monthlyPlanPriceCents = this.catalogService.getMonthlyPriceCents();
    const batchOption = dto.setupBatchTier
      ? this.catalogService.getSetupBatchOption(dto.setupBatchTier)
      : null;

    const gatewayAddon = dto.includeGatewayAddon ? this.catalogService.getGatewayAddon() : null;
    const gatewayAddonPriceCents = gatewayAddon ? gatewayAddon.priceCents : 0;

    const setupPriceCents = batchOption ? batchOption.priceCents : 0;
    const totalPriceCents = monthlyPlanPriceCents + setupPriceCents + gatewayAddonPriceCents;
    const referenceCode = this.generateReferenceCode(
      batchOption || gatewayAddon ? 'HIVE-BUMP' : 'HIVE-PLAN',
    );

    const contactPhone = dto.contactPhone?.trim() || null;
    const sourceDescription = dto.sourceDescription?.trim() || null;

    let gatewayCharge: AsaasChargeResult | null = null;
    let paymentProvider: 'ASAAS' | 'PIX_MANUAL' = 'PIX_MANUAL';

    if (this.asaasService?.isConfigured()) {
      const cpfCnpj = cleanAndValidateCpfCnpj(dto.payerCpfCnpj || user.config?.cnpjEmitente);
      if (!cpfCnpj) {
        throw new BadRequestException(
          'Informe um CPF ou CNPJ válido para gerar sua cobrança no Asaas (Pix, Cartão ou Boleto).',
        );
      }

      if (dto.payerCpfCnpj) {
        await this.maybePersistPayerDocument(
          userId,
          Boolean(user.config),
          user.config?.cnpjEmitente,
          cpfCnpj,
        );
      }

      const customerId = await this.asaasService.ensureCustomer({
        userId,
        name: user.config?.storeName || user.name || 'Lojista Hive ERP',
        email: user.email,
        cpfCnpj,
        mobilePhone: contactPhone || user.phone || user.config?.whatsappNumber,
      });

      const chargeDescription = [
        this.catalogService.getMonthlyPlanName(),
        batchOption?.label,
        gatewayAddon ? 'Módulo Checkout Online no Catálogo' : null,
      ]
        .filter(Boolean)
        .join(' + ');

      gatewayCharge = await this.asaasService.createCharge({
        customerId,
        valueCents: totalPriceCents,
        description: `${chargeDescription} (${user.config?.storeName || user.name})`,
        externalReference: referenceCode,
        billingType: 'UNDEFINED',
      });
      paymentProvider = 'ASAAS';
    }

    const whatsappMessage = this.buildWhatsappMessage({
      storeName: user.config?.storeName || user.name,
      slug: user.config?.publicSlug || null,
      email: user.email,
      referenceCode,
      includeMonthlyPlan: true,
      monthlyPlanPriceCents,
      batchLabel: batchOption?.label,
      setupPriceCents: batchOption?.priceCents,
      includeGatewayAddon: Boolean(dto.includeGatewayAddon),
      gatewayAddonPriceCents,
      totalPriceCents,
      contactPhone,
      sourceDescription,
    });

    const whatsappUrl = this.catalogService.buildWhatsappUrl(whatsappMessage);

    const setupRequestId = await this.prisma.$transaction(async (tx) => {
      let createdSetupId: string | null = null;

      if (batchOption) {
        const setupReq = await tx.productSetupRequest.create({
          data: {
            userId,
            batchTier: batchOption.tier,
            maxProducts: batchOption.maxProducts,
            priceCents: batchOption.priceCents,
            includeMonthlyPlan: true,
            monthlyPlanPriceCents,
            totalPriceCents,
            status: SetupRequestStatus.PENDING,
            referenceCode,
            contactPhone,
            sourceDescription,
            whatsappMessage,
          },
        });
        createdSetupId = setupReq.id;
      }

      await tx.billingEvent.create({
        data: {
          userId,
          actorUserId: userId,
          action: BillingActionType.CHECKOUT_INTENT_CREATED,
          amountCents: totalPriceCents,
          referenceCode,
          note: [
            gatewayCharge ? 'Cobrança Asaas: Plano mensal HiveERP' : 'Intenção Pix: Plano mensal HiveERP',
            batchOption?.label,
            gatewayAddon ? 'Módulo Gateway no Catálogo' : null,
          ]
            .filter(Boolean)
            .join(' + '),
          metadata: {
            includeMonthlyPlan: true,
            setupBatchTier: batchOption?.tier ?? null,
            setupMaxProducts: batchOption?.maxProducts ?? null,
            setupRequestId: createdSetupId,
            includeGatewayAddon: Boolean(dto.includeGatewayAddon),
            paymentProvider,
            ...(gatewayCharge
              ? {
                  asaasPaymentId: gatewayCharge.paymentId,
                  asaasInvoiceUrl: gatewayCharge.invoiceUrl,
                }
              : {}),
          },
        },
      });

      return createdSetupId;
    });

    const pix = this.catalogService.getPixConfig();
    const pixCopyPaste = gatewayCharge
      ? gatewayCharge.pixCopyPaste
      : this.buildManualPixCopyPaste(pix, totalPriceCents, referenceCode);

    return {
      referenceCode,
      monthlyPlanPriceCents,
      setupBatchTier: batchOption?.tier ?? null,
      setupBatchMaxProducts: batchOption?.maxProducts ?? null,
      setupPriceCents,
      includeGatewayAddon: Boolean(dto.includeGatewayAddon),
      gatewayAddonPriceCents,
      totalPriceCents,
      paymentProvider,
      pix,
      pixCopyPaste,
      gatewayCharge,
      supportWhatsapp: this.catalogService.getSupportWhatsapp(),
      whatsappMessage,
      whatsappUrl,
      setupRequestId,
    };
  }

  async createSetupRequest(
    userId: string,
    dto: CreateSetupRequestDto,
    isSuperAdmin = false,
  ): Promise<
    ProductSetupRequestSummary & {
      paymentProvider?: 'ASAAS' | 'PIX_MANUAL';
      pix: ReturnType<BillingCatalogService['getPixConfig']>;
      pixCopyPaste?: string | null;
      gatewayCharge?: AsaasChargeResult | null;
      whatsappUrl: string | null;
    }
  > {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { config: true },
    });

    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    await this.subscriptionService.ensureForUser(userId, isSuperAdmin);

    const batchOption = this.catalogService.getSetupBatchOption(dto.batchTier);
    const includeMonthlyPlan = Boolean(dto.includeMonthlyPlan);
    const monthlyPlanPriceCents = includeMonthlyPlan ? this.catalogService.getMonthlyPriceCents() : 0;
    const totalPriceCents = batchOption.priceCents + monthlyPlanPriceCents;
    const referenceCode = this.generateReferenceCode('HIVE-SETUP');

    const contactPhone = dto.contactPhone?.trim() || null;
    const sourceDescription = dto.sourceDescription?.trim() || null;

    let gatewayCharge: AsaasChargeResult | null = null;
    let paymentProvider: 'ASAAS' | 'PIX_MANUAL' = 'PIX_MANUAL';

    if (this.asaasService?.isConfigured()) {
      const cpfCnpj = cleanAndValidateCpfCnpj(dto.payerCpfCnpj || user.config?.cnpjEmitente);
      if (!cpfCnpj) {
        throw new BadRequestException(
          'Informe um CPF ou CNPJ válido para gerar sua cobrança no Asaas (Pix, Cartão ou Boleto).',
        );
      }

      if (dto.payerCpfCnpj) {
        await this.maybePersistPayerDocument(
          userId,
          Boolean(user.config),
          user.config?.cnpjEmitente,
          cpfCnpj,
        );
      }

      const customerId = await this.asaasService.ensureCustomer({
        userId,
        name: user.config?.storeName || user.name || 'Lojista Hive ERP',
        email: user.email,
        cpfCnpj,
        mobilePhone: contactPhone || user.phone || user.config?.whatsappNumber,
      });

      const chargeDescription = `${batchOption.label}${includeMonthlyPlan ? ' + Plano Mensal HiveERP' : ''}`;
      gatewayCharge = await this.asaasService.createCharge({
        customerId,
        valueCents: totalPriceCents,
        description: `${chargeDescription} (${user.config?.storeName || user.name})`,
        externalReference: referenceCode,
        billingType: 'UNDEFINED',
      });
      paymentProvider = 'ASAAS';
    }

    const whatsappMessage = this.buildWhatsappMessage({
      storeName: user.config?.storeName || user.name,
      slug: user.config?.publicSlug || null,
      email: user.email,
      referenceCode,
      includeMonthlyPlan,
      monthlyPlanPriceCents,
      batchLabel: batchOption.label,
      setupPriceCents: batchOption.priceCents,
      totalPriceCents,
      contactPhone,
      sourceDescription,
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const setupRequest = await tx.productSetupRequest.create({
        data: {
          userId,
          batchTier: batchOption.tier,
          maxProducts: batchOption.maxProducts,
          priceCents: batchOption.priceCents,
          includeMonthlyPlan,
          monthlyPlanPriceCents,
          totalPriceCents,
          status: SetupRequestStatus.PENDING,
          referenceCode,
          contactPhone,
          sourceDescription,
          whatsappMessage,
        },
      });

      await tx.billingEvent.create({
        data: {
          userId,
          actorUserId: userId,
          action: BillingActionType.SETUP_REQUEST_CREATED,
          amountCents: totalPriceCents,
          referenceCode,
          note: `${batchOption.label}${includeMonthlyPlan ? ' + Plano Mensal' : ''}`,
          metadata: {
            batchTier: batchOption.tier,
            maxProducts: batchOption.maxProducts,
            includeMonthlyPlan,
            setupRequestId: setupRequest.id,
            paymentProvider,
            ...(gatewayCharge
              ? {
                  asaasPaymentId: gatewayCharge.paymentId,
                  asaasInvoiceUrl: gatewayCharge.invoiceUrl,
                }
              : {}),
          },
        },
      });

      return setupRequest;
    });

    const pix = this.catalogService.getPixConfig();
    const pixCopyPaste = gatewayCharge
      ? gatewayCharge.pixCopyPaste
      : this.buildManualPixCopyPaste(pix, totalPriceCents, referenceCode);

    return {
      ...created,
      paymentProvider,
      pix,
      pixCopyPaste,
      gatewayCharge,
      whatsappUrl: this.catalogService.buildWhatsappUrl(whatsappMessage),
    };
  }

  async listSetupRequests(userId: string) {
    return this.prisma.productSetupRequest.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancelSetupRequest(id: string, userId: string) {
    const existing = await this.prisma.productSetupRequest.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      throw new NotFoundException('Solicitação de setup não encontrada');
    }

    if (existing.status !== SetupRequestStatus.PENDING) {
      throw new BadRequestException('Apenas solicitações pendentes podem ser canceladas');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.productSetupRequest.update({
        where: { id: existing.id },
        data: {
          status: SetupRequestStatus.CANCELED,
          canceledAt: new Date(),
        },
      });

      await tx.billingEvent.create({
        data: {
          userId,
          actorUserId: userId,
          action: BillingActionType.SETUP_REQUEST_STATUS_CHANGED,
          referenceCode: existing.referenceCode,
          note: 'Solicitação de setup cancelada pelo lojista.',
          metadata: {
            setupRequestId: existing.id,
            fromStatus: existing.status,
            toStatus: SetupRequestStatus.CANCELED,
          },
        },
      });

      return updated;
    });
  }

  private async findAccountedPaymentEvent(userId: string, paymentId?: string) {
    if (!paymentId) return null;
    return this.prisma.billingEvent.findFirst({
      where: {
        userId,
        action: {
          in: [
            BillingActionType.SUBSCRIPTION_ACTIVATED,
            BillingActionType.SUBSCRIPTION_EXTENDED,
          ],
        },
        metadata: {
          path: ['paymentId'],
          equals: paymentId,
        },
      },
    });
  }

  private async findPendingLinkedSetupRequest(
    userId: string,
    setupRequestId?: string,
    externalReference?: string | null,
  ) {
    if ((!setupRequestId && !externalReference) || !this.prisma.productSetupRequest?.findFirst) {
      return null;
    }
    return this.prisma.productSetupRequest.findFirst({
      where: setupRequestId
        ? { id: setupRequestId, userId, status: SetupRequestStatus.PENDING }
        : { referenceCode: externalReference!, userId, status: SetupRequestStatus.PENDING },
    });
  }

  private async cancelSubscriptionFromWebhook(params: {
    user: { id: string; subscription?: unknown; config?: { hasGatewayAddon?: boolean } | null };
    paidCents: number;
    dto: BillingWebhookDto;
    eventName: string;
    note: string;
  }): Promise<BillingWebhookProcessResult> {
    if (params.user.subscription) {
      await this.prisma.subscription.update({
        where: { userId: params.user.id },
        data: { status: SubscriptionStatus.CANCELED },
      });
    }

    if (params.user.config?.hasGatewayAddon) {
      await this.prisma.config.update({
        where: { userId: params.user.id },
        data: { hasGatewayAddon: false },
      });
    }

    await this.prisma.billingEvent.create({
      data: {
        userId: params.user.id,
        action: BillingActionType.SUBSCRIPTION_CANCELED,
        amountCents: params.paidCents,
        referenceCode: params.dto.id,
        note: params.note,
        metadata: {
          gatewayEventId: params.dto.id,
          paymentId: params.dto.payment?.id,
        },
      },
    });

    return { success: true, canceled: true, event: params.eventName };
  }

  /**
   * Processamento Seguro e Idempotente de Webhooks do Gateway de Faturamento (Anti-Fraude Zero Trust)
   */
  async processWebhook(dto: BillingWebhookDto): Promise<BillingWebhookProcessResult> {
    if (!dto || !dto.id) {
      throw new BadRequestException('Payload do webhook inválido ou sem identificador de evento');
    }

    const eventName = String(dto.event).toUpperCase();
    if (!dto.payment) {
      return { success: true, unhandledEvent: eventName };
    }

    const handledEvents = new Set<string>(Object.values(GatewayWebhookEvent));
    if (!handledEvents.has(eventName)) {
      return { success: true, unhandledEvent: eventName };
    }

    // Camada 2: Proteção Anti-Replay / Idempotência Atômica
    const existingEvent = await this.prisma.billingEvent.findFirst({
      where: {
        referenceCode: dto.id,
      },
    });

    if (existingEvent) {
      return {
        success: true,
        idempotent: true,
        message: 'Evento já processado anteriormente',
        eventId: existingEvent.id,
      };
    }

    // Correlaciona cobrança criada pelo Hive ERP via externalReference (ex: HIVE-PLAN-...)
    const externalReference = dto.payment?.externalReference?.trim() || null;
    const intentEvent =
      externalReference && !dto.metadata?.userId
        ? await this.prisma.billingEvent.findFirst({
            where: {
              referenceCode: externalReference,
              action: {
                in: [BillingActionType.CHECKOUT_INTENT_CREATED, BillingActionType.SETUP_REQUEST_CREATED],
              },
            },
            orderBy: { createdAt: 'desc' },
          })
        : null;

    // Identificação do Lojista (Tenant)
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const resolvedFromKnownSource = dto.metadata?.userId || intentEvent?.userId || null;
    const userId =
      resolvedFromKnownSource ||
      (externalReference && UUID_REGEX.test(externalReference) ? externalReference : null);
    if (!userId) {
      return {
        success: true,
        ignored: true,
        message: 'Cobrança externa não vinculada ao Hive ERP ignorada',
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        subscription: true,
        config: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`Lojista ${userId} não encontrado no sistema`);
    }

    const intentMeta = ((intentEvent?.metadata as Record<string, any> | null) ?? {});
    const includeMonthlyPlan = intentEvent ? intentMeta.includeMonthlyPlan !== false : true;
    const includeGatewayAddon = Boolean(
      dto.metadata?.includeGatewayAddon ?? intentMeta.includeGatewayAddon,
    );
    const setupRequestId = (intentMeta.setupRequestId as string | undefined) || undefined;
    const paidCents = Math.round((Number(dto.payment?.value) || 0) * 100);

    // Eventos de Pagamento Confirmado (Ativação / Renovação)
    if (
      eventName === GatewayWebhookEvent.PAYMENT_RECEIVED ||
      eventName === GatewayWebhookEvent.PAYMENT_CONFIRMED
    ) {
      // Idempotência por payment.id (evita duplicar +30d entre PAYMENT_CONFIRMED e PAYMENT_RECEIVED no cartão)
      const alreadyAccountedPayment = await this.findAccountedPaymentEvent(user.id, dto.payment?.id);
      if (alreadyAccountedPayment) {
        return {
          success: true,
          idempotent: true,
          message: 'Pagamento já contabilizado anteriormente',
          eventId: alreadyAccountedPayment.id,
        };
      }

      // Camada 3: Verificação de Integridade de Valor (Anti-Fraude de Centavos)
      const basePlanCents = user.subscription?.monthlyPriceCents || 9700;
      const expectedMinimumCents =
        intentEvent?.amountCents && intentEvent.amountCents > 0
          ? intentEvent.amountCents
          : includeGatewayAddon
            ? basePlanCents + 4900
            : basePlanCents;

      // Se o valor pago for menor que o esperado (tolerância zero para adulteração)
      if (paidCents < expectedMinimumCents) {
        await this.prisma.billingEvent.create({
          data: {
            userId: user.id,
            action: BillingActionType.ACCOUNT_SUSPENDED,
            amountCents: paidCents,
            referenceCode: dto.id,
            note: `ALERTA ANTI-FRAUDE: Pagamento recebido com valor divergente (esperado R$ ${(expectedMinimumCents / 100).toFixed(2)}, recebido R$ ${(paidCents / 100).toFixed(2)})`,
            metadata: {
              gatewayEventId: dto.id,
              paymentId: dto.payment?.id,
              status: dto.payment?.status,
              externalReference,
              flaggedAsSuspicious: true,
            },
          },
        });

        return {
          success: false,
          flagged: true,
          message: 'Pagamento recebido com valor divergente do plano. Registrado para auditoria.',
        };
      }

      const now = new Date();
      let newPeriodEnd: Date | null = user.subscription?.currentPeriodEnd ?? null;

      if (includeMonthlyPlan) {
        const currentPeriodEnd = user.subscription?.currentPeriodEnd;
        if (currentPeriodEnd && new Date(currentPeriodEnd).getTime() > now.getTime()) {
          newPeriodEnd = new Date(new Date(currentPeriodEnd).getTime() + 30 * 24 * 60 * 60 * 1000);
        } else {
          newPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        }

        // Atualização atômica da Subscription
        await this.prisma.subscription.upsert({
          where: { userId: user.id },
          update: {
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: now,
            currentPeriodEnd: newPeriodEnd,
            activatedAt: user.subscription?.activatedAt || now,
            lastPaymentNote: `Pago via Gateway (${dto.payment?.billingType || 'ONLINE'}) - R$ ${(paidCents / 100).toFixed(2)}`,
          },
          create: {
            userId: user.id,
            status: SubscriptionStatus.ACTIVE,
            monthlyPriceCents: basePlanCents,
            trialStartsAt: now,
            trialEndsAt: now,
            currentPeriodStart: now,
            currentPeriodEnd: newPeriodEnd,
            activatedAt: now,
            lastPaymentNote: `Pago via Gateway (${dto.payment?.billingType || 'ONLINE'}) - R$ ${(paidCents / 100).toFixed(2)}`,
          },
        });
      }

      // Se contratou o Add-on de Gateway, ativa na Config da loja
      if (includeGatewayAddon && user.config) {
        await this.prisma.config.update({
          where: { userId: user.id },
          data: {
            hasGatewayAddon: true,
          },
        });
      }

      // Atualiza solicitação de Implantação VIP vinculada (se houver)
      const linkedSetup = await this.findPendingLinkedSetupRequest(
        user.id,
        setupRequestId,
        externalReference,
      );
      if (linkedSetup) {
        await this.prisma.productSetupRequest.update({
          where: { id: linkedSetup.id },
          data: {
            status: SetupRequestStatus.PAID,
            paidAt: now,
          },
        });
      }

      // Registro Imutável de Auditoria
      const createdEvent = await this.prisma.billingEvent.create({
        data: {
          userId: user.id,
          action:
            user.subscription?.status === SubscriptionStatus.ACTIVE
              ? BillingActionType.SUBSCRIPTION_EXTENDED
              : BillingActionType.SUBSCRIPTION_ACTIVATED,
          amountCents: paidCents,
          daysGranted: includeMonthlyPlan ? 30 : 0,
          referenceCode: dto.id,
          note: `Pagamento confirmado com sucesso via Webhook do Gateway (${eventName})`,
          metadata: {
            gatewayEventId: dto.id,
            paymentId: dto.payment?.id,
            billingType: dto.payment?.billingType,
            status: dto.payment?.status,
            externalReference,
            includeMonthlyPlan,
            includeGatewayAddon,
            setupRequestId: setupRequestId ?? null,
          },
        },
      });

      return {
        success: true,
        activated: includeMonthlyPlan,
        extendedDays: includeMonthlyPlan ? 30 : 0,
        periodEnd: newPeriodEnd,
        billingEventId: createdEvent.id,
      };
    }

    // Eventos de Inadimplência / Atraso
    if (eventName === GatewayWebhookEvent.PAYMENT_OVERDUE) {
      const now = new Date();
      const currentPeriodEnd = user.subscription?.currentPeriodEnd;

      if (
        user.subscription &&
        (!currentPeriodEnd || new Date(currentPeriodEnd).getTime() <= now.getTime())
      ) {
        await this.prisma.subscription.update({
          where: { userId: user.id },
          data: { status: SubscriptionStatus.EXPIRED },
        });
      }

      await this.prisma.billingEvent.create({
        data: {
          userId: user.id,
          action: BillingActionType.SUBSCRIPTION_EXPIRED,
          amountCents: paidCents,
          referenceCode: dto.id,
          note: `Cobrança vencida sem confirmação de pagamento (${eventName})`,
          metadata: {
            gatewayEventId: dto.id,
            paymentId: dto.payment?.id,
          },
        },
      });

      return { success: true, processed: true, event: eventName };
    }

    // Evento de Estorno / Reembolso
    if (eventName === GatewayWebhookEvent.PAYMENT_REFUNDED) {
      return this.cancelSubscriptionFromWebhook({
        user,
        paidCents,
        dto,
        eventName,
        note: `Assinatura cancelada por reembolso/estorno de pagamento (${eventName})`,
      });
    }

    // Exclusão de cobrança: só cancela assinatura se o payment.id já havia sido contabilizado
    if (eventName === GatewayWebhookEvent.PAYMENT_DELETED) {
      const accountedPayment = await this.findAccountedPaymentEvent(user.id, dto.payment?.id);
      if (accountedPayment) {
        return this.cancelSubscriptionFromWebhook({
          user,
          paidCents,
          dto,
          eventName,
          note: `Assinatura cancelada por exclusão de pagamento já contabilizado (${eventName})`,
        });
      }

      const linkedSetup = await this.findPendingLinkedSetupRequest(
        user.id,
        setupRequestId,
        externalReference,
      );
      if (linkedSetup) {
        await this.prisma.productSetupRequest.update({
          where: { id: linkedSetup.id },
          data: {
            status: SetupRequestStatus.CANCELED,
            canceledAt: new Date(),
          },
        });
      }

      return {
        success: true,
        canceled: false,
        ignored: true,
        event: eventName,
        message: 'Cobrança pendente removida no gateway sem impactar assinatura ativa/trial',
      };
    }

    return { success: true, unhandledEvent: eventName };
  }
}
