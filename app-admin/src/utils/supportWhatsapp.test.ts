import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUPPORT_WHATSAPP,
  getSupportWhatsappNumber,
  getSupportWhatsappUrl,
} from './supportWhatsapp';

describe('supportWhatsapp', () => {
  it('retorna o número padrão oficial quando não informado ou inválido', () => {
    expect(getSupportWhatsappNumber('')).toBe(DEFAULT_SUPPORT_WHATSAPP);
    expect(getSupportWhatsappNumber(null)).toBe(DEFAULT_SUPPORT_WHATSAPP);
    expect(getSupportWhatsappNumber('123')).toBe(DEFAULT_SUPPORT_WHATSAPP);
  });

  it('normaliza telefone brasileiro sem DDI adicionando 55', () => {
    expect(getSupportWhatsappNumber('(11) 92824-3338')).toBe('5511928243338');
  });

  it('preserva telefone que já possui DDI 55', () => {
    expect(getSupportWhatsappNumber('5511928243338')).toBe('5511928243338');
  });

  it('gera URL completa do WhatsApp com mensagem encodada', () => {
    const url = getSupportWhatsappUrl('Olá Hive ERP!', '(11) 92824-3338');
    expect(url).toBe('https://wa.me/5511928243338?text=Ol%C3%A1%20Hive%20ERP!');
  });
});
