import { crc16Ccitt, generateStaticPixBrCode } from './pix-brcode.util';

describe('pix-brcode.util (BRCode Estático Banco Central)', () => {
  it('gera payload EMVCo válido com valor, beneficiário e CRC16 verificado', () => {
    const payload = generateStaticPixBrCode({
      key: 'pix@hiveerp.com.br',
      merchantName: 'Hive ERP Servicos',
      merchantCity: 'São Paulo',
      amountCents: 9700,
      txid: 'HIVE-PLAN-20261201-ABC123',
    });

    expect(payload.startsWith('000201')).toBe(true);
    expect(payload).toContain('br.gov.bcb.pix');
    expect(payload).toContain('pix@hiveerp.com.br');
    expect(payload).toContain('540597.00');
    expect(payload).toContain('5802BR');
    expect(payload).toContain('5917Hive ERP Servicos');
    expect(payload).toContain('6009Sao Paulo');
    expect(payload).toContain('HIVEPLAN20261201ABC123');

    const bodyWithoutCrc = payload.slice(0, -4);
    const actualCrc = payload.slice(-4);
    expect(bodyWithoutCrc.endsWith('6304')).toBe(true);
    expect(actualCrc).toBe(crc16Ccitt(bodyWithoutCrc));
  });

  it('usa txid *** quando não informado', () => {
    const payload = generateStaticPixBrCode({
      key: '11999998888',
      amountCents: 14900,
    });

    expect(payload).toContain('62070503***');
  });
});
