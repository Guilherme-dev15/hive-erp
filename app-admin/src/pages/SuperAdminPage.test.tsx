import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SuperAdminPage } from './SuperAdminPage';

const {
  mockGetOverview,
  mockGetTenants,
  mockUpdateTenantSub,
  mockGetSetupRequests,
  mockUpdateSetupRequest,
  mockImportForTenant,
  mockGetAccessKey,
  mockSetAccessKey,
  mockClearAccessKey,
  mockVerifyAccessKey,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockGetOverview: vi.fn(),
  mockGetTenants: vi.fn(),
  mockUpdateTenantSub: vi.fn(),
  mockGetSetupRequests: vi.fn(),
  mockUpdateSetupRequest: vi.fn(),
  mockImportForTenant: vi.fn(),
  mockGetAccessKey: vi.fn(),
  mockSetAccessKey: vi.fn(),
  mockClearAccessKey: vi.fn(),
  mockVerifyAccessKey: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock('../services/apiService', () => ({
  getSuperAdminOverview: mockGetOverview,
  getSuperAdminTenants: mockGetTenants,
  updateTenantSubscription: mockUpdateTenantSub,
  getSuperAdminSetupRequests: mockGetSetupRequests,
  updateSuperAdminSetupRequest: mockUpdateSetupRequest,
  importProductsForTenant: mockImportForTenant,
  getPlatformAccessKey: mockGetAccessKey,
  setPlatformAccessKey: mockSetAccessKey,
  clearPlatformAccessKey: mockClearAccessKey,
  verifyPlatformAccessKey: mockVerifyAccessKey,
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: mockToastSuccess,
    error: vi.fn(),
  },
}));

describe('SuperAdminPage (Gestão de Lojas, Trials e Order Bumps)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessKey.mockReturnValue('chave-teste-valida');
    mockGetOverview.mockResolvedValue({
      totalTenants: 4,
      trialTenants: 2,
      activePaidTenants: 1,
      exemptTenants: 1,
      expiredOrCanceledTenants: 0,
      suspendedTenants: 0,
      pendingSetupRequests: 1,
      inProgressSetupRequests: 0,
      completedSetupRequests: 0,
      estimatedMrrCents: 9700,
      setupRevenueCents: 0,
    });
    mockGetTenants.mockResolvedValue([
      {
        id: 'tenant-b',
        name: 'Maria Joalheira',
        email: 'maria@pratas.com',
        active: true,
        createdAt: '2026-11-01T10:00:00Z',
        storeName: 'Pratas do Brasil',
        slug: 'pratas-brasil',
        whatsappNumber: '5511988887777',
        productsCount: 12,
        ordersCount: 3,
        openSetupRequestsCount: 1,
        subscription: {
          status: 'TRIAL',
          effectiveStatus: 'TRIAL',
          isBlocked: false,
          isExempt: false,
          planCode: 'PRO_MONTHLY',
          monthlyPriceCents: 9700,
          trialStartsAt: '2026-11-01T10:00:00Z',
          trialEndsAt: '2026-11-15T10:00:00Z',
          currentPeriodStart: null,
          currentPeriodEnd: null,
          daysRemaining: 4,
        },
      },
    ]);
    mockGetSetupRequests.mockResolvedValue([
      {
        id: 'setup-1',
        userId: 'tenant-b',
        storeName: 'Pratas do Brasil',
        slug: 'pratas-brasil',
        ownerName: 'Maria Joalheira',
        ownerEmail: 'maria@pratas.com',
        storeWhatsapp: '5511988887777',
        batchTier: 'UP_TO_200',
        maxProducts: 200,
        priceCents: 14900,
        includeMonthlyPlan: true,
        monthlyPlanPriceCents: 9700,
        totalPriceCents: 24600,
        status: 'PENDING',
        referenceCode: 'HIVE-BUMP-20261111-1234',
        contactPhone: '11988887777',
        sourceDescription: 'Planilha fornecedor',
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
    ]);
  });

  it('exibe KPIs, lista lojas e ativa +30 dias de assinatura para lojista', async () => {
    mockUpdateTenantSub.mockResolvedValue({ userId: 'tenant-b', active: true });

    render(<SuperAdminPage />);

    expect(await screen.findByText('Pratas do Brasil')).toBeInTheDocument();
    expect(screen.getByText('maria@pratas.com')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /\+30d Ativar/i }));

    await waitFor(() => {
      expect(mockUpdateTenantSub).toHaveBeenCalledWith(
        'tenant-b',
        expect.objectContaining({
          action: 'ACTIVATE_MONTHLY',
          days: 30,
        }),
      );
    });
  });

  it('alterna para aba de Implantação & Lotes e confirma pagamento combinado com ativação mensal', async () => {
    mockUpdateSetupRequest.mockResolvedValue({ setupRequest: { id: 'setup-1', status: 'PAID' } });

    render(<SuperAdminPage />);

    const setupsTab = await screen.findByRole('button', {
      name: /Implantação & Lotes de Produtos/i,
    });
    fireEvent.click(setupsTab);

    expect(await screen.findByText('HIVE-BUMP-20261111-1234')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar Pago \+ Ativar Plano/i }));

    await waitFor(() => {
      expect(mockUpdateSetupRequest).toHaveBeenCalledWith(
        'setup-1',
        expect.objectContaining({
          status: 'PAID',
          activateMonthlyPlanToo: true,
        }),
      );
    });
  });

  it('abre modal de remarketing e permite selecionar template e copiar mensagem WhatsApp', async () => {
    const { container } = render(<SuperAdminPage />);

    expect(await screen.findByText('Pratas do Brasil')).toBeInTheDocument();

    const remarketingBtn = screen.getByRole('button', { name: /Remarketing/i });
    fireEvent.click(remarketingBtn);

    expect(await screen.findByText(/Remarketing de Vendas ERP/i)).toBeInTheDocument();
    expect(screen.getByText(/Alerta de Expiração de Trial/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Abrir WhatsApp/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText(/Resgate de Loja Expirada/i));
    const messageBox = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(messageBox).toBeTruthy();
    expect(messageBox.value).toContain('pratas-brasil');
    expect(messageBox.value).not.toContain('hive-erp.vercel.app/c/');
  });

  it('exige desbloqueio no Cofre quando não há chave em sessionStorage e permite bloquear novamente', async () => {
    mockGetAccessKey.mockReturnValue(null);
    mockVerifyAccessKey.mockResolvedValue({ verified: true });

    render(<SuperAdminPage />);

    expect(screen.getByText('Cofre de Acesso Restrito')).toBeInTheDocument();
    expect(mockGetOverview).not.toHaveBeenCalled();

    const input = screen.getByLabelText('Chave Secreta de Sessão');
    fireEvent.change(input, { target: { value: 'minha-chave-forte' } });
    fireEvent.click(screen.getByRole('button', { name: /Desbloquear Console/i }));

    await waitFor(() => {
      expect(mockVerifyAccessKey).toHaveBeenCalledWith('minha-chave-forte');
      expect(mockSetAccessKey).toHaveBeenCalledWith('minha-chave-forte');
    });

    expect(await screen.findByText('Pratas do Brasil')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Bloquear Cofre/i }));
    expect(mockClearAccessKey).toHaveBeenCalled();
    expect(screen.getByText('Cofre de Acesso Restrito')).toBeInTheDocument();
  });
});
