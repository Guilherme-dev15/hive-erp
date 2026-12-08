import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { DetalhePedidoModal } from './DetalhePedidoModal';

vi.mock('../services/apiService', () => ({
  updateAdminOrderStatus: vi.fn().mockResolvedValue({ success: true }),
}));

describe('DetalhePedidoModal', () => {
  it('não renderiza quando isOpen é false', () => {
    const { container } = render(
      <DetalhePedidoModal
        isOpen={false}
        onClose={vi.fn()}
        pedido={null}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renderiza corretamente quando total é uma string (Prisma Decimal) sem quebrar toFixed', () => {
    const pedidoMock: any = {
      id: 'ped-12345',
      status: 'Em Separação',
      customerName: 'Maria Silva',
      customerPhone: '11999998888',
      total: '179.80', // String do Decimal
      subtotal: '179.80',
      discount: '0',
      notes: 'Entregar na portaria',
      items: [
        {
          name: 'Anel Solitário Prata 925',
          salePrice: '89.90',
          quantity: 2,
        },
      ],
    };

    render(
      <DetalhePedidoModal
        isOpen={true}
        onClose={vi.fn()}
        pedido={pedidoMock}
      />
    );

    expect(screen.getAllByText(/PEDIDO #PED-12345/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Maria Silva')).toBeInTheDocument();
    expect(screen.getByText('Anel Solitário Prata 925')).toBeInTheDocument();
    expect(screen.getByText('x2')).toBeInTheDocument();
    // Valida que o total foi formatado como R$ 179,80 sem erro
    expect(screen.getAllByText(/179,80/i).length).toBeGreaterThan(0);
  });

  it('renderiza corretamente quando total é number', () => {
    const pedidoMock: any = {
      id: 'ped-67890',
      status: 'Concluído',
      customerName: 'João Santos',
      customerPhone: '11988887777',
      total: 89.9,
      items: [
        {
          name: 'Colar Ponto de Luz',
          salePrice: 89.9,
          quantidade: 1, // formato legado
        },
      ],
    };

    render(
      <DetalhePedidoModal
        isOpen={true}
        onClose={vi.fn()}
        pedido={pedidoMock}
      />
    );

    expect(screen.getByText('João Santos')).toBeInTheDocument();
    expect(screen.getByText('Colar Ponto de Luz')).toBeInTheDocument();
    expect(screen.getByText('x1')).toBeInTheDocument();
    expect(screen.getAllByText(/89,90/i).length).toBeGreaterThan(0);
  });

  it('chama onClose ao clicar no botão de fechar', () => {
    const onCloseMock = vi.fn();
    const pedidoMock: any = {
      id: 'ped-close',
      status: 'Enviado',
      customerName: 'Cliente Teste',
      total: 50,
      items: [],
    };

    render(
      <DetalhePedidoModal
        isOpen={true}
        onClose={onCloseMock}
        pedido={pedidoMock}
      />
    );

    // Botão de fechar (X icon)
    const buttons = screen.getAllByRole('button');
    const closeBtn = buttons.find((btn) => btn.querySelector('svg.lucide-x'));
    expect(closeBtn).toBeDefined();
    if (closeBtn) {
      fireEvent.click(closeBtn);
      expect(onCloseMock).toHaveBeenCalled();
    }
  });

  it('usa os dados reais da loja (storeConfig) no comprovante e na declaração de conteúdo sem expor "Hive ERP"', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const pedidoMock: any = {
      id: 'ped-store-1',
      status: 'Pago',
      customerName: 'Mariana Costa',
      customerPhone: '11977776666',
      total: 199.9,
      items: [{ name: 'Brinco Pérola', salePrice: 199.9, quantity: 1 }],
    };

    const { container } = render(
      <DetalhePedidoModal
        isOpen={true}
        onClose={vi.fn()}
        pedido={pedidoMock}
        storeConfig={{
          storeName: 'Aurora Joias',
          cnpjEmitente: '12.345.678/0001-90',
          whatsappNumber: '11988887777',
        }}
      />
    );

    expect(screen.getByText('Aurora Joias • CNPJ/CPF: 12.345.678/0001-90')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Visualizar na Tela/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Declaração de Conteúdo$/i }));

    expect(screen.getByText('Aurora Joias')).toBeInTheDocument();
    expect(screen.getByText('CNPJ/CPF: 12.345.678/0001-90')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Imprimir Declaração de Conteúdo/i }));
    expect(screen.getAllByText('Aurora Joias').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('WhatsApp: 11988887777')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Hive ERP/i);
    printSpy.mockRestore();
  });
});
