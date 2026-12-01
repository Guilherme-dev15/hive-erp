import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Topbar } from './Topbar';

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

vi.mock('../services/apiService', () => ({
  getAdminProdutos: vi.fn().mockResolvedValue([]),
  getCustomers: vi.fn().mockResolvedValue([]),
  getAdminOrders: vi.fn().mockResolvedValue([]),
}));

describe('Topbar', () => {
  it('exibe busca global e módulos sem referências a emissão de NF-e/SEFAZ', () => {
    render(<Topbar paginaAtual="dashboard" onOpenMobile={vi.fn()} onNavigate={vi.fn()} />);

    const searchInput = screen.getByRole('searchbox') as HTMLInputElement;
    expect(searchInput.placeholder).toBe('Buscar produtos, clientes, pedidos, módulos... (Ctrl+K)');
    expect(searchInput.placeholder).not.toMatch(/nf-e/i);

    fireEvent.focus(searchInput);

    expect(screen.getByText('Pedidos, Orçamentos & Comprovantes')).toBeInTheDocument();
    expect(screen.queryByText(/Emissão de NF-e/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/SEFAZ/i)).not.toBeInTheDocument();
  });
});
