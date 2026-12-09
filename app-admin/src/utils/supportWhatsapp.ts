export const DEFAULT_SUPPORT_WHATSAPP = '5511928243338';

export function getSupportWhatsappNumber(raw?: string | null): string {
  const source = raw ?? (import.meta.env.VITE_SUPPORT_WHATSAPP as string | undefined);
  const digits = (source ?? '').replace(/\D/g, '');
  if (digits.length < 10) {
    return DEFAULT_SUPPORT_WHATSAPP;
  }
  return digits.startsWith('55') ? digits : `55${digits}`;
}

export function getSupportWhatsappUrl(message: string, raw?: string | null): string {
  const phone = getSupportWhatsappNumber(raw);
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}
