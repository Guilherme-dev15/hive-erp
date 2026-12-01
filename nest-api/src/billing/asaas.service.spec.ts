import { BadRequestException } from '@nestjs/common';
import { AsaasService, cleanAndValidateCpfCnpj } from './asaas.service';

describe('AsaasService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    delete process.env.ASAAS_API_KEY;
    delete process.env.BILLING_GATEWAY_API_KEY;
    delete process.env.ASAAS_ENV;
    delete process.env.ASAAS_API_URL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('cleanAndValidateCpfCnpj', () => {
    it('valida CPF e CNPJ válidos removendo pontuação', () => {
      expect(cleanAndValidateCpfCnpj('529.982.247-25')).toBe('52998224725');
      expect(cleanAndValidateCpfCnpj('11.222.333/0001-81')).toBe('11222333000181');
    });

    it('rejeita CPFs/CNPJs inválidos ou repetidos', () => {
      expect(cleanAndValidateCpfCnpj('11111111111')).toBeNull();
      expect(cleanAndValidateCpfCnpj('52998224720')).toBeNull();
      expect(cleanAndValidateCpfCnpj('11222333000180')).toBeNull();
      expect(cleanAndValidateCpfCnpj('abc')).toBeNull();
    });
  });

  it('detecta sandbox pela chave _hmlg_ e usa api-sandbox.asaas.com/v3', () => {
    process.env.ASAAS_API_KEY = '$aact_hmlg_sandbox_key_123';
    const service = new AsaasService();

    expect(service.isConfigured()).toBe(true);
    expect(service.getEnvironment()).toBe('sandbox');
    expect(service.getBaseUrl()).toBe('https://api-sandbox.asaas.com/v3');
  });

  it('cria cliente no Asaas e emite cobrança com invoiceUrl + QR Code Pix dinâmico', async () => {
    process.env.ASAAS_API_KEY = '$aact_hmlg_test';

    const mockFetch = jest
      .fn()
      // 1. GET /customers?externalReference=
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ data: [] }),
      })
      // 2. GET /customers?email=
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ data: [] }),
      })
      // 3. POST /customers
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ id: 'cus_0001' }),
      })
      // 4. POST /payments
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            id: 'pay_0001',
            status: 'PENDING',
            billingType: 'UNDEFINED',
            dueDate: '2026-12-04',
            invoiceUrl: 'https://sandbox.asaas.com/i/pay_0001',
            bankSlipUrl: 'https://sandbox.asaas.com/b/pdf/pay_0001',
          }),
      })
      // 5. GET /payments/pay_0001/pixQrCode
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            encodedImage: 'BASE64_QR_IMAGE',
            payload: '000201PIX_ASAAS',
            expirationDate: '2026-12-04 23:59:59',
          }),
      });

    global.fetch = mockFetch as any;

    const service = new AsaasService();
    const customerId = await service.ensureCustomer({
      userId: 'user-1',
      name: 'Hive Pratas',
      email: 'loja@hive.com',
      cpfCnpj: '52998224725',
      mobilePhone: '+5511999998888',
    });

    expect(customerId).toBe('cus_0001');

    const charge = await service.createCharge({
      customerId,
      valueCents: 9700,
      description: 'Plano Mensal HiveERP',
      externalReference: 'HIVE-PLAN-20261201-AAA111',
    });

    expect(charge).toEqual(
      expect.objectContaining({
        provider: 'ASAAS',
        environment: 'sandbox',
        paymentId: 'pay_0001',
        invoiceUrl: 'https://sandbox.asaas.com/i/pay_0001',
        pixQrCodeBase64: 'BASE64_QR_IMAGE',
        pixCopyPaste: '000201PIX_ASAAS',
      }),
    );

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      'https://api-sandbox.asaas.com/v3/customers',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"mobilePhone":"11999998888"'),
      }),
    );
  });

  it('mantém invoiceUrl funcionando mesmo se pixQrCode retornar erro 400 na conta Asaas', async () => {
    process.env.ASAAS_API_KEY = '$aact_prod_live';
    process.env.ASAAS_ENV = 'production';

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            id: 'pay_prod_1',
            status: 'PENDING',
            billingType: 'UNDEFINED',
            dueDate: '2026-12-04',
            invoiceUrl: 'https://www.asaas.com/i/pay_prod_1',
          }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ errors: [{ description: 'Chave Pix não cadastrada' }] }),
      }) as any;

    const service = new AsaasService();
    const charge = await service.createCharge({
      customerId: 'cus_live',
      valueCents: 9700,
      description: 'Plano Mensal',
      externalReference: 'HIVE-PLAN-LIVE',
    });

    expect(charge.invoiceUrl).toBe('https://www.asaas.com/i/pay_prod_1');
    expect(charge.pixQrCodeBase64).toBeNull();
    expect(charge.pixCopyPaste).toBeNull();
  });

  it('lança BadRequestException quando Asaas retorna erro 400 ao criar cliente', async () => {
    process.env.ASAAS_API_KEY = '$aact_hmlg_test';

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ data: [] }) })
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ data: [] }) })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ errors: [{ description: 'CPF/CNPJ inválido' }] }),
      }) as any;

    const service = new AsaasService();
    await expect(
      service.ensureCustomer({
        userId: 'user-1',
        name: 'Loja',
        email: 'loja@teste.com',
        cpfCnpj: '52998224725',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
