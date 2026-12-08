import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfiguracoesPage } from './ConfiguracoesPage';
import { getCatalogUrl } from '../utils/catalogUrl';

const mockGetConfig = vi.fn();
const mockSaveConfig = vi.fn();

vi.mock('../services/apiService', () => ({
  getConfig: () => mockGetConfig(),
  saveConfig: (data: any) => mockSaveConfig(data),
}));

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      primaryColor: '#D4AF37',
      secondaryColor: '#343434',
      storeName: 'Loja Teste',
      slug: 'loja-teste',
    },
    setTheme: vi.fn(),
    refreshTheme: vi.fn(),
    loadingTheme: false,
  }),
}));

vi.mock('react-hot-toast', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
  Toaster: () => null,
}));

import { toast } from 'react-hot-toast';

describe('ConfiguracoesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carrega dados de configuracao e renderiza inputs de cores', async () => {
    mockGetConfig.mockResolvedValue({
      storeName: 'Loja Teste',
      slug: 'loja-teste',
      primaryColor: '#10B981',
      secondaryColor: '#1F2937',
      whatsappNumber: '11999999999',
    });

    render(<ConfiguracoesPage />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Loja Teste')).toBeInTheDocument();
    });

    // Inputs de cor principal e secundária
    const colorPickers = screen.getAllByDisplayValue('#10B981');
    expect(colorPickers.length).toBeGreaterThan(0);

    const storeLink = screen.getByRole('link', { name: /Ver Minha Loja/i });
    expect(storeLink).toHaveAttribute('href', getCatalogUrl('loja-teste'));
  });

  it('permite alterar as cores e submeter com sucesso', async () => {
    mockGetConfig.mockResolvedValue({
      storeName: 'Loja Teste',
      slug: 'loja-teste',
      primaryColor: '#D4AF37',
      secondaryColor: '#343434',
    });
    mockSaveConfig.mockResolvedValue({});

    render(<ConfiguracoesPage />);

    await waitFor(() => {
      expect(screen.getByDisplayValue('Loja Teste')).toBeInTheDocument();
    });

    // Alterar cor principal
    const colorInputs = screen.getAllByDisplayValue('#D4AF37');
    fireEvent.change(colorInputs[0], { target: { name: 'primaryColor', value: '#FF0000' } });

    // Salvar
    const submitBtn = screen.getByRole('button', { name: /Salvar Configurações/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockSaveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          primaryColor: '#FF0000',
        }),
      );
      expect(toast.success).toHaveBeenCalledWith('Loja atualizada com sucesso!');
    });
  });

  it('exibe apenas Dados da Empresa & Comprovantes sem campos de SEFAZ/NF-e e envia cnpjEmitente e nfeProximoNumero', async () => {
    mockGetConfig.mockResolvedValue({
      storeName: 'Loja Teste',
      slug: 'loja-teste',
      primaryColor: '#D4AF37',
      secondaryColor: '#343434',
      cnpjEmitente: '12.345.678/0001-90',
      nfeProximoNumero: 7,
    });
    mockSaveConfig.mockResolvedValue({});

    const { container } = render(<ConfiguracoesPage />);

    expect(await screen.findByText('Dados da Empresa & Comprovantes')).toBeInTheDocument();
    expect(screen.queryByText(/Emissão Fiscal \(NF-e \/ SEFAZ\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Série da NF-e/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Inscrição Estadual/i)).not.toBeInTheDocument();

    const cnpjInput = container.querySelector('input[name="cnpjEmitente"]') as HTMLInputElement;
    const numeroInput = container.querySelector('input[name="nfeProximoNumero"]') as HTMLInputElement;
    expect(cnpjInput).toBeTruthy();
    expect(numeroInput).toBeTruthy();

    fireEvent.change(cnpjInput, { target: { name: 'cnpjEmitente', value: '98.765.432/0001-10' } });
    fireEvent.change(numeroInput, { target: { name: 'nfeProximoNumero', value: '15' } });

    fireEvent.click(screen.getByRole('button', { name: /Salvar Configurações/i }));

    await waitFor(() => {
      expect(mockSaveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          cnpjEmitente: '98.765.432/0001-10',
          nfeProximoNumero: 15,
        }),
      );
    });
  });
});
