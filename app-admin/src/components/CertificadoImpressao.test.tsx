import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CertificadoImpressao } from './CertificadoImpressao';

describe('CertificadoImpressao', () => {
  it('exibe storeName e warrantyText configurados pela loja', () => {
    const pedido: any = {
      id: 'ped-12345',
      customerName: 'Ana Paula',
      createdAt: '2026-12-01T10:00:00Z',
      items: [{ name: 'Colar Dourado', quantity: 2, code: 'COL-01' }],
    };
    const config: any = {
      storeName: 'Aurora Semijoias',
      primaryColor: '#B8860B',
      warrantyText: 'Garantia de 1 ano no banho.',
      whatsappNumber: '11988887777',
    };

    render(<CertificadoImpressao pedido={pedido} config={config} />);

    expect(screen.getByText('Aurora Semijoias')).toBeInTheDocument();
    expect(screen.getByText('"Garantia de 1 ano no banho."')).toBeInTheDocument();
    expect(screen.getByText('Ana Paula')).toBeInTheDocument();
    expect(screen.getByText('2x Colar Dourado')).toBeInTheDocument();
  });

  it('usa fallback neutro "Sua Loja" e texto universal sem menção fixa a Prata 925 ou HivePratas', () => {
    const pedido: any = {
      id: 'ped-99999',
      customerName: 'Carlos Lima',
      createdAt: '2026-12-01T10:00:00Z',
      items: [{ name: 'Pulseira Couro', quantity: 1 }],
    };

    const { container } = render(
      <CertificadoImpressao pedido={pedido} config={null} />
    );

    expect(screen.getByText('Sua Loja')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/HivePratas/i);
    expect(container.textContent).not.toMatch(/Prata 925/i);
    expect(container.textContent).not.toMatch(/garantia vitalícia/i);
  });

  it('suporta tanto quantity (NestJS) quanto quantidade (legado) nos itens', () => {
    const pedido: any = {
      id: 'ped-abc12',
      customerName: 'Beatriz Souza',
      createdAt: '2026-12-01T10:00:00Z',
      items: [
        { name: 'Brinco Gota', quantity: 3 },
        { name: 'Anel Cravejado', quantidade: 2 },
      ],
    };

    render(<CertificadoImpressao pedido={pedido} config={null} />);

    expect(screen.getByText('3x Brinco Gota')).toBeInTheDocument();
    expect(screen.getByText('2x Anel Cravejado')).toBeInTheDocument();
  });
});
