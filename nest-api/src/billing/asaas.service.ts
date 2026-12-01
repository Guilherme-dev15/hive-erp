import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';

export interface AsaasChargeResult {
  provider: 'ASAAS';
  environment: 'sandbox' | 'production';
  paymentId: string;
  status: string;
  billingType: string;
  dueDate: string;
  invoiceUrl: string | null;
  bankSlipUrl: string | null;
  pixQrCodeBase64: string | null;
  pixCopyPaste: string | null;
  pixExpirationDate: string | null;
}

const OFFICIAL_SANDBOX_BASE_URL = 'https://api-sandbox.asaas.com/v3';
const OFFICIAL_PROD_BASE_URL = 'https://api.asaas.com/v3';

function isValidCpf(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check = (sum * 10) % 11;
  if (check === 10) check = 0;
  if (check !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * (11 - i);
  }
  check = (sum * 10) % 11;
  if (check === 10) check = 0;
  return check === Number(digits[10]);
}

function isValidCnpj(digits: string): boolean {
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) return false;

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(digits[i]) * weights1[i];
  }
  let remainder = sum % 11;
  const digit1 = remainder < 2 ? 0 : 11 - remainder;
  if (digit1 !== Number(digits[12])) return false;

  sum = 0;
  for (let i = 0; i < 13; i += 1) {
    sum += Number(digits[i]) * weights2[i];
  }
  remainder = sum % 11;
  const digit2 = remainder < 2 ? 0 : 11 - remainder;
  return digit2 === Number(digits[13]);
}

export function cleanAndValidateCpfCnpj(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && isValidCpf(digits)) return digits;
  if (digits.length === 14 && isValidCnpj(digits)) return digits;
  return null;
}

function normalizeBrazilMobileDigits(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  if (digits.length === 10 || digits.length === 11) {
    return digits;
  }
  return undefined;
}

function formatDueDate(dueDays = 3): string {
  const target = new Date(Date.now() + Math.max(0, dueDays) * 24 * 60 * 60 * 1000);
  return target.toISOString().slice(0, 10);
}

@Injectable()
export class AsaasService {
  private readonly logger = new Logger(AsaasService.name);

  getApiKey(): string {
    return (process.env.ASAAS_API_KEY || process.env.BILLING_GATEWAY_API_KEY || '').trim();
  }

  isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  getEnvironment(): 'sandbox' | 'production' {
    const rawEnv = (process.env.ASAAS_ENV || '').trim().toLowerCase();
    if (rawEnv === 'sandbox' || rawEnv === 'production') {
      return rawEnv;
    }

    const apiKey = this.getApiKey();
    if (apiKey.includes('_hmlg_')) return 'sandbox';
    if (apiKey.includes('_prod_')) return 'production';

    return process.env.NODE_ENV === 'production' ? 'production' : 'sandbox';
  }

  getBaseUrl(): string {
    const override = (process.env.ASAAS_API_URL || '').trim().replace(/\/+$/, '');
    if (
      override &&
      (override.startsWith('https://api-sandbox.asaas.com/') ||
        override.startsWith('https://api.asaas.com/') ||
        override === 'https://api-sandbox.asaas.com' ||
        override === 'https://api.asaas.com')
    ) {
      return override.endsWith('/v3') ? override : `${override}/v3`;
    }

    return this.getEnvironment() === 'sandbox'
      ? OFFICIAL_SANDBOX_BASE_URL
      : OFFICIAL_PROD_BASE_URL;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new BadGatewayException('Chave do gateway Asaas não configurada');
    }

    const url = `${this.getBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
    let response: Response;

    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(12000),
        headers: {
          'Content-Type': 'application/json',
          access_token: apiKey,
          'User-Agent': 'HiveERP/1.0',
          ...(init.headers || {}),
        },
      });
    } catch (error) {
      this.logger.error(`Falha de comunicação com Asaas em ${path}: ${(error as Error).message}`);
      throw new BadGatewayException('Não foi possível conectar ao gateway Asaas. Tente novamente.');
    }

    const text = await response.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }

    if (!response.ok) {
      const apiMessage =
        body?.errors?.[0]?.description ||
        body?.message ||
        `Erro HTTP ${response.status} ao comunicar com Asaas`;

      this.logger.warn(`Erro Asaas (${response.status}) em ${path}: ${apiMessage}`);
      if (response.status >= 400 && response.status < 500) {
        throw new BadRequestException(apiMessage);
      }
      throw new BadGatewayException(apiMessage);
    }

    return body as T;
  }

  async ensureCustomer(params: {
    userId: string;
    name: string;
    email: string;
    cpfCnpj: string;
    mobilePhone?: string | null;
  }): Promise<string> {
    const mobilePhone = normalizeBrazilMobileDigits(params.mobilePhone);

    const byExternal = await this.request<{ data?: Array<{ id: string; cpfCnpj?: string; externalReference?: string }> }>(
      `/customers?externalReference=${encodeURIComponent(params.userId)}`,
    );

    let existing = byExternal?.data?.[0];

    if (!existing && params.email) {
      const byEmail = await this.request<{ data?: Array<{ id: string; cpfCnpj?: string; externalReference?: string }> }>(
        `/customers?email=${encodeURIComponent(params.email)}`,
      );
      existing = byEmail?.data?.[0];
    }

    if (existing?.id) {
      const existingCpfCnpj = (existing.cpfCnpj || '').replace(/\D/g, '');
      if (existingCpfCnpj !== params.cpfCnpj || existing.externalReference !== params.userId) {
        await this.request(`/customers/${existing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: params.name,
            email: params.email,
            cpfCnpj: params.cpfCnpj,
            ...(mobilePhone ? { mobilePhone } : {}),
            externalReference: params.userId,
          }),
        });
      }
      return existing.id;
    }

    const created = await this.request<{ id: string }>('/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: params.name,
        email: params.email,
        cpfCnpj: params.cpfCnpj,
        ...(mobilePhone ? { mobilePhone } : {}),
        externalReference: params.userId,
        notificationDisabled: false,
      }),
    });

    if (!created?.id) {
      throw new BadGatewayException('Asaas não retornou o identificador do cliente');
    }

    return created.id;
  }

  async createCharge(params: {
    customerId: string;
    valueCents: number;
    description: string;
    externalReference: string;
    dueDays?: number;
    billingType?: 'UNDEFINED' | 'PIX' | 'CREDIT_CARD' | 'BOLETO';
  }): Promise<AsaasChargeResult> {
    const dueDate = formatDueDate(params.dueDays ?? 3);
    const billingType = params.billingType ?? 'UNDEFINED';

    const payment = await this.request<{
      id: string;
      status: string;
      billingType: string;
      dueDate: string;
      invoiceUrl?: string | null;
      bankSlipUrl?: string | null;
    }>('/payments', {
      method: 'POST',
      body: JSON.stringify({
        customer: params.customerId,
        billingType,
        value: Number((params.valueCents / 100).toFixed(2)),
        dueDate,
        description: params.description.slice(0, 500),
        externalReference: params.externalReference,
      }),
    });

    let pixQrCodeBase64: string | null = null;
    let pixCopyPaste: string | null = null;
    let pixExpirationDate: string | null = null;

    try {
      const qr = await this.request<{
        encodedImage?: string | null;
        payload?: string | null;
        expirationDate?: string | null;
      }>(`/payments/${payment.id}/pixQrCode`);
      pixQrCodeBase64 = qr?.encodedImage || null;
      pixCopyPaste = qr?.payload || null;
      pixExpirationDate = qr?.expirationDate || null;
    } catch (error) {
      this.logger.warn(
        `QR Code Pix ainda indisponível para cobrança ${payment.id}: ${(error as Error).message}`,
      );
    }

    return {
      provider: 'ASAAS',
      environment: this.getEnvironment(),
      paymentId: payment.id,
      status: payment.status || 'PENDING',
      billingType: payment.billingType || billingType,
      dueDate: payment.dueDate || dueDate,
      invoiceUrl: payment.invoiceUrl || null,
      bankSlipUrl: payment.bankSlipUrl || null,
      pixQrCodeBase64,
      pixCopyPaste,
      pixExpirationDate,
    };
  }
}
