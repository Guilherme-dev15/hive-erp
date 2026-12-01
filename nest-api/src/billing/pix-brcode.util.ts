function formatEmvField(id: string, value: string): string {
  const length = String(value.length).padStart(2, '0');
  return `${id}${length}${value}`;
}

function sanitizeAscii(input: string, maxLength: number, fallback: string): string {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .,-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);

  return normalized || fallback;
}

function sanitizeTxid(input?: string | null): string {
  if (!input) return '***';
  const cleaned = input.replace(/[^A-Za-z0-9]/g, '').slice(0, 25);
  return cleaned || '***';
}

export function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function generateStaticPixBrCode(params: {
  key: string;
  merchantName?: string | null;
  merchantCity?: string | null;
  amountCents?: number | null;
  txid?: string | null;
}): string {
  const pixKey = params.key.trim();
  const merchantName = sanitizeAscii(params.merchantName || 'HIVE ERP', 25, 'HIVE ERP');
  const merchantCity = sanitizeAscii(params.merchantCity || 'SAO PAULO', 15, 'SAO PAULO');
  const txid = sanitizeTxid(params.txid);

  const merchantAccountInfo =
    formatEmvField('00', 'br.gov.bcb.pix') + formatEmvField('01', pixKey);

  const parts: string[] = [
    formatEmvField('00', '01'),
    formatEmvField('26', merchantAccountInfo),
    formatEmvField('52', '0000'),
    formatEmvField('53', '986'),
  ];

  if (params.amountCents && params.amountCents > 0) {
    const decimalAmount = (params.amountCents / 100).toFixed(2);
    parts.push(formatEmvField('54', decimalAmount));
  }

  parts.push(
    formatEmvField('58', 'BR'),
    formatEmvField('59', merchantName),
    formatEmvField('60', merchantCity),
    formatEmvField('62', formatEmvField('05', txid)),
  );

  const payloadWithoutCrc = `${parts.join('')}6304`;
  return `${payloadWithoutCrc}${crc16Ccitt(payloadWithoutCrc)}`;
}
