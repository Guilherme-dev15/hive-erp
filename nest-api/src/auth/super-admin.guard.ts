import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { getAdminEmails, isAuthorizedSuperAdminUid } from './auth.guard';

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

@Injectable()
export class SuperAdminGuard implements CanActivate {
  private readonly logger = new Logger(SuperAdminGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<any>();
    const response = http.getResponse<any>();

    if (request?.method === 'OPTIONS') {
      return true;
    }

    const method = request?.method || 'GET';
    const path = request?.originalUrl || request?.url || '/';
    const ip =
      request?.headers?.['x-forwarded-for'] ||
      request?.headers?.['x-real-ip'] ||
      request?.ip ||
      'unknown';

    const user = request?.user;
    const normalizedEmail = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    const adminEmails = getAdminEmails();

    if (
      !user?.id ||
      user.isSuperAdmin !== true ||
      !normalizedEmail ||
      !adminEmails.includes(normalizedEmail) ||
      !isAuthorizedSuperAdminUid(user.legacyId)
    ) {
      this.logger.warn(
        `Tentativa de acesso ao console operacional bloqueada (404 stealth): ${method} ${path} | email=${normalizedEmail || 'anon'} | ip=${ip}`,
      );
      throw new NotFoundException(`Cannot ${method} ${path}`);
    }

    const expectedKey = (process.env.SUPER_ADMIN_ACCESS_KEY || '').trim();
    if (process.env.NODE_ENV === 'production' && !expectedKey) {
      this.logger.error(
        'CRÍTICO: SUPER_ADMIN_ACCESS_KEY não configurada em ambiente de produção (fail-closed)',
      );
      throw new NotFoundException(`Cannot ${method} ${path}`);
    }

    if (expectedKey) {
      const rawKeyHeader = request?.headers?.['x-platform-access-key'];
      const providedKey = (
        Array.isArray(rawKeyHeader) ? rawKeyHeader[0] : rawKeyHeader || ''
      ).trim();

      if (!providedKey || !timingSafeCompare(providedKey, expectedKey)) {
        this.logger.warn(
          `Chave de acesso ausente ou inválida para ${normalizedEmail} em ${method} ${path} | ip=${ip}`,
        );
        throw new UnauthorizedException({
          statusCode: 401,
          code: 'OPS_PASSKEY_REQUIRED',
          message: 'Chave de acesso necessária.',
        });
      }
    }

    if (response && typeof response.setHeader === 'function') {
      response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      response.setHeader('Pragma', 'no-cache');
      response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }

    return true;
  }
}
