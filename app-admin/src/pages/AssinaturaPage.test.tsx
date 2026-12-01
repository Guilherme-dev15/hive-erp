import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AssinaturaPage } from './AssinaturaPage';

const {
  mockGetBillingStatus,
  mockCreateCheckoutIntent,
  mockCreateSetupRequest,
  mockCancelSetupRequest,
  mockRefreshAuth,
  mockToastSuccess,
  mockToastError,
} = vi.hoisted(() => ({
  mockGetBillingStatus: vi.fn(),
  mockCreateCheckoutIntent: vi.fn(),
  mockCreateSetupRequest: vi.fn(),
  mockCancelSetupRequest: vi.fn(),
  mockRefreshAuth: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    userData: {
      name: 'Maria Joalheira',
      role: 'admin',
      active: true,
      isSuperAdmin: false,
      store: { id: 'cfg-1', storeName: 'Pratas Teste', slug: 'pratas-teste' },
    },
    refreshAuth: mockRefreshAuth,
  }),
}));

vi.mock('../services/apiService', () => ({
  getBillingStatus: mockGetBillingStatus,
  createBillingCheckoutIntent: mockCreateCheckoutIntent,
  createProductSetupRequest: mockCreateSetupRequest,
  cancelProductSetupRequest: mockCancelSetupRequest,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: mockToastSuccess,
    error: mockToastError,
  },
}));

const baseStatusResponse = {
  subscription: {
    status: 'TRIAL' as const,
    effectiveStatus: 'TRIAL' as const,
    isBlocked: false,
    isExempt: false,
    planCode: 'PRO_MONTHLY',
    monthlyPriceCents: 9700,
    trialStartsAt: '2026-11-01T00:00:00Z',
    trialEndsAt: '2026-11-15T00:00:00Z',
    currentPeriodStart: null,
    currentPeriodEnd: null,
    daysRemaining: 8,
  },
  catalog: {
    trialDays: 14,
    monthlyPlan: {
      code: 'PRO_MONTHLY',
      name: 'Plano Mensal HiveERP',
      priceCents: 9700,
      description: 'Acesso completo ao ERP e Catálogo.',
    },
    setupBatches: [
      {
        tier: 'UP_TO_200' as const,
        label: 'Setup Lote até 200 produtos',
        description: 'Até 200 produtos cadastrados.',
        maxProducts: 200,
        priceCents: 14900,
      },
      {
        tier: 'UP_TO_300' as const,
        label: 'Setup Lote até 300 produtos',
        description: 'Até 300 produtos cadastrados.',
        maxProducts: 300,
        priceCents: 19900,
      },
      {
        tier: 'UP_TO_500' as const,
        label: 'Setup Lote até 500 produtos',
        description: 'Até 500 produtos cadastrados.',
        maxProducts: 500,
        priceCents: 29900,
      },
    ],
    pix: {
      configured: true,
      key: 'pix-chave-exemplo@hiveerp.com.br',
      keyType: 'E-mail',
      beneficiary: 'HiveERP Tecnologia',
    },
    supportWhatsapp: '5511999998888',
  },
  setupRequests: [
    {
      id: 'req-pending-1',
      batchTier: 'UP_TO_200' as const,
      maxProducts: 200,
      priceCents: 14900,
      includeMonthlyPlan: false,
      monthlyPlanPriceCents: 0,
      totalPriceCents: 14900,
      status: 'PENDING' as const,
      referenceCode: 'HIVE-SETUP-20261111-112233',
      contactPhone: null,
      sourceDescription: null,
      whatsappMessage: null,
      adminNotes: null,
      importedCount: null,
      paidAt: null,
      startedAt: null,
      completedAt: null,
      canceledAt: null,
      createdAt: '2026-11-11T10:00:00Z',
      updatedAt: '2026-11-11T10:00:00Z',
    },
  ],
  recentBillingEvents: [],
};

describe('AssinaturaPage (Plano Mensal + Order Bump Setup por Lote)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetBillingStatus.mockResolvedValue(baseStatusResponse);
  });

  it('permite marcar Order Bump de 300 produtos, calcula o total combinado e exibe instruções Pix/WhatsApp', async () => {
    mockCreateCheckoutIntent.mockResolvedValue({
      referenceCode: 'HIVE-BUMP-20261111-AABBCC',
      monthlyPlanPriceCents: 9700,
      setupBatchTier: 'UP_TO_300',
      setupBatchMaxProducts: 300,
      setupPriceCents: 19900,
      totalPriceCents: 29600,
      pix: baseStatusResponse.catalog.pix,
      supportWhatsapp: '5511999998888',
      whatsappMessage: 'Resumo Teste',
      whatsappUrl: 'https://wa.me/5511999998888?text=Resumo%20Teste',
      setupRequestId: 'setup-new-1',
    });

    render(<AssinaturaPage />);

    await waitFor(() => {
      expect(screen.getAllByText('Plano Mensal HiveERP').length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /Até 300 produtos/i }));

    const checkoutBtn = screen.getByRole('button', { name: /Confirmar Plano Pro \+ Implantação VIP/i });
    expect(checkoutBtn.textContent).toMatch(/296,00/);

    fireEvent.click(checkoutBtn);

    await waitFor(() => {
      expect(mockCreateCheckoutIntent).toHaveBeenCalledWith(
        expect.objectContaining({
          setupBatchTier: 'UP_TO_300',
        }),
      );
    });

    expect(await screen.findByText('HIVE-BUMP-20261111-AABBCC')).toBeInTheDocument();
    expect(screen.getByText('pix-chave-exemplo@hiveerp.com.br')).toBeInTheDocument();
    expect(screen.getByText(/HiveERP Tecnologia/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Enviar Comprovante no WhatsApp/i })).toHaveAttribute(
      'href',
      'https://wa.me/5511999998888?text=Resumo%20Teste',
    );
  });

  it('quando Asaas está configurado, exige CPF/CNPJ e exibe QR Code Pix dinâmico + botão da Fatura Asaas', async () => {
    mockGetBillingStatus.mockResolvedValue({
      ...baseStatusResponse,
      payerDocument: null,
      catalog: {
        ...baseStatusResponse.catalog,
        gateway: { configured: true, provider: 'ASAAS', environment: 'sandbox' },
      },
    });

    mockCreateCheckoutIntent.mockResolvedValue({
      referenceCode: 'HIVE-PLAN-20261201-ASAAS1',
      monthlyPlanPriceCents: 9700,
      setupBatchTier: null,
      setupBatchMaxProducts: null,
      setupPriceCents: 0,
      totalPriceCents: 9700,
      paymentProvider: 'ASAAS',
      pix: { configured: false, key: null, keyType: null, beneficiary: null },
      pixCopyPaste: '000201ASAAS_COPY_PASTE',
      gatewayCharge: {
        provider: 'ASAAS',
        environment: 'sandbox',
        paymentId: 'pay_asaas_1',
        status: 'PENDING',
        billingType: 'UNDEFINED',
        dueDate: '2026-12-04',
        invoiceUrl: 'https://sandbox.asaas.com/i/pay_asaas_1',
        bankSlipUrl: null,
        pixQrCodeBase64: 'AAAA',
        pixCopyPaste: '000201ASAAS_COPY_PASTE',
        pixExpirationDate: '2026-12-04 23:59:59',
      },
      supportWhatsapp: '5511999998888',
      whatsappMessage: 'Resumo',
      whatsappUrl: 'https://wa.me/5511999998888?text=Resumo',
      setupRequestId: null,
    });

    render(<AssinaturaPage />);

    const cpfInput = await screen.findByLabelText(/CPF ou CNPJ do Responsável/i);
    const submitBtn = screen.getByRole('button', { name: /Confirmar Assinatura Plano Pro/i });

    // Sem CPF/CNPJ não deve disparar
    fireEvent.click(submitBtn);
    expect(mockToastError).toHaveBeenCalledWith(expect.stringMatching(/CPF.*CNPJ/i));
    expect(mockCreateCheckoutIntent).not.toHaveBeenCalled();

    fireEvent.change(cpfInput, { target: { value: '529.982.247-25' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockCreateCheckoutIntent).toHaveBeenCalledWith(
        expect.objectContaining({
          payerCpfCnpj: '52998224725',
        }),
      );
    });

    expect(await screen.findByText(/Cobrança Asaas Gerada/i)).toBeInTheDocument();
    expect(screen.getByAltText('QR Code Pix Asaas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar Pix Copia e Cola/i })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Pagar com Cartão, Pix ou Boleto \(Fatura Asaas\)/i }),
    ).toHaveAttribute('href', 'https://sandbox.asaas.com/i/pay_asaas_1');
  });

  it('quando nenhuma chave nem Asaas está configurada, mostra orientação clara de pagamento via WhatsApp', async () => {
    mockGetBillingStatus.mockResolvedValue({
      ...baseStatusResponse,
      catalog: {
        ...baseStatusResponse.catalog,
        pix: { configured: false, key: null, keyType: null, beneficiary: null },
        gateway: { configured: false, provider: null, environment: null },
      },
    });

    mockCreateCheckoutIntent.mockResolvedValue({
      referenceCode: 'HIVE-PLAN-NOKEY',
      monthlyPlanPriceCents: 9700,
      setupBatchTier: null,
      setupBatchMaxProducts: null,
      setupPriceCents: 0,
      totalPriceCents: 9700,
      paymentProvider: 'PIX_MANUAL',
      pix: { configured: false, key: null, keyType: null, beneficiary: null },
      pixCopyPaste: null,
      gatewayCharge: null,
      supportWhatsapp: '5511999998888',
      whatsappMessage: 'Resumo',
      whatsappUrl: 'https://wa.me/5511999998888?text=Resumo',
      setupRequestId: null,
    });

    render(<AssinaturaPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Confirmar Assinatura Plano Pro/i }));

    expect(await screen.findByText(/Pagamento assistido pelo suporte/i)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Receber Link de Pagamento no WhatsApp/i }),
    ).toBeInTheDocument();
  });

  it('exibe alerta claro de painel bloqueado com vitrine online quando mode é blocked e permite cancelar solicitação PENDING', async () => {
    mockCancelSetupRequest.mockResolvedValue({
      ...baseStatusResponse.setupRequests[0],
      status: 'CANCELED',
    });

    render(<AssinaturaPage mode="blocked" />);

    expect(
      await screen.findByText(/Seu período de acesso ao painel expirou/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Abrir Vitrine Pública/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cancelar/i }));

    await waitFor(() => {
      expect(mockCancelSetupRequest).toHaveBeenCalledWith('req-pending-1');
    });
  });
});
