import { ExecutionContext, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { SuperAdminGuard } from './super-admin.guard';

describe('SuperAdminGuard (Modo Stealth + 2º Fator)', () => {
  const guard = new SuperAdminGuard();
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAdminEmails = process.env.ADMIN_EMAILS;
  const prevSuperAdminUids = process.env.SUPER_ADMIN_UIDS;
  const prevAccessKey = process.env.SUPER_ADMIN_ACCESS_KEY;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.ADMIN_EMAILS;
    delete process.env.SUPER_ADMIN_UIDS;
    delete process.env.SUPER_ADMIN_ACCESS_KEY;
  });

  afterEach(() => {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prevAdminEmails;
    if (prevSuperAdminUids === undefined) delete process.env.SUPER_ADMIN_UIDS;
    else process.env.SUPER_ADMIN_UIDS = prevSuperAdminUids;
    if (prevAccessKey === undefined) delete process.env.SUPER_ADMIN_ACCESS_KEY;
    else process.env.SUPER_ADMIN_ACCESS_KEY = prevAccessKey;
  });

  const createContext = (
    req: Record<string, any>,
    res: { setHeader: jest.Mock } = { setHeader: jest.fn() },
  ): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', originalUrl: '/api/v2/_internal/ops/overview', headers: {}, ...req }),
        getResponse: () => res,
      }),
    }) as unknown as ExecutionContext;

  it('rejeita com NotFoundException (404 stealth) quando usuário não possui id', () => {
    expect(() =>
      guard.canActivate(createContext({ user: { id: null } })),
    ).toThrow(NotFoundException);
  });

  it('rejeita com NotFoundException (404 stealth) para lojista OWNER comum', () => {
    expect(() =>
      guard.canActivate(
        createContext({
          user: {
            id: 'tenant-1',
            legacyId: 'uid-lojista',
            email: 'lojista@pratas.com',
            role: 'OWNER',
            isSuperAdmin: false,
          },
        }),
      ),
    ).toThrow(NotFoundException);
  });

  it('rejeita com NotFoundException (404 stealth) se isSuperAdmin estiver marcado sem e-mail da allowlist', () => {
    expect(() =>
      guard.canActivate(
        createContext({
          user: {
            id: 'tenant-forged',
            legacyId: 'uid-forged',
            email: 'invasor@loja.com',
            role: 'OWNER',
            isSuperAdmin: true,
          },
        }),
      ),
    ).toThrow(NotFoundException);
  });

  it('rejeita com NotFoundException (404 stealth) se UID não pertencer a SUPER_ADMIN_UIDS', () => {
    process.env.SUPER_ADMIN_UIDS = 'uid-master-real';

    expect(() =>
      guard.canActivate(
        createContext({
          user: {
            id: 'admin-uuid',
            legacyId: 'uid-diferente',
            email: 'guilherme.macedo1598@gmail.com',
            role: 'OWNER',
            isSuperAdmin: true,
          },
        }),
      ),
    ).toThrow(NotFoundException);
  });

  it('rejeita com NotFoundException (404 stealth) em produção se SUPER_ADMIN_ACCESS_KEY estiver ausente', () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_EMAILS = 'guilherme.macedo1598@gmail.com';
    process.env.SUPER_ADMIN_UIDS = 'uid-master-real';
    delete process.env.SUPER_ADMIN_ACCESS_KEY;

    expect(() =>
      guard.canActivate(
        createContext({
          user: {
            id: 'admin-uuid',
            legacyId: 'uid-master-real',
            email: 'guilherme.macedo1598@gmail.com',
            role: 'OWNER',
            isSuperAdmin: true,
          },
        }),
      ),
    ).toThrow(NotFoundException);
  });

  it('lança UnauthorizedException OPS_PASSKEY_REQUIRED quando Master autenticado não envia ou erra x-platform-access-key', () => {
    process.env.SUPER_ADMIN_ACCESS_KEY = 'chave-secreta-super-forte';
    process.env.SUPER_ADMIN_UIDS = 'uid-master-real';

    const masterUser = {
      id: 'admin-uuid',
      legacyId: 'uid-master-real',
      email: 'guilherme.macedo1598@gmail.com',
      role: 'OWNER',
      isSuperAdmin: true,
    };

    try {
      guard.canActivate(createContext({ user: masterUser, headers: {} }));
      throw new Error('Deveria ter lançado UnauthorizedException');
    } catch (err) {
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).getResponse()).toEqual(
        expect.objectContaining({ code: 'OPS_PASSKEY_REQUIRED' }),
      );
    }

    expect(() =>
      guard.canActivate(
        createContext({
          user: masterUser,
          headers: { 'x-platform-access-key': 'chave-errada' },
        }),
      ),
    ).toThrow(UnauthorizedException);
  });

  it('permite administrador da plataforma e emite headers no-store/noindex com chave válida', () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_EMAILS = 'guilherme.macedo1598@gmail.com';
    process.env.SUPER_ADMIN_UIDS = 'uid-master-real';
    process.env.SUPER_ADMIN_ACCESS_KEY = 'chave-secreta-super-forte';

    const setHeader = jest.fn();
    const allowed = guard.canActivate(
      createContext(
        {
          headers: { 'x-platform-access-key': 'chave-secreta-super-forte' },
          user: {
            id: 'admin-uuid',
            legacyId: 'uid-master-real',
            email: 'guilherme.macedo1598@gmail.com',
            role: 'OWNER',
            isSuperAdmin: true,
          },
        },
        { setHeader },
      ),
    );

    expect(allowed).toBe(true);
    expect(setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, private',
    );
    expect(setHeader).toHaveBeenCalledWith('Pragma', 'no-cache');
    expect(setHeader).toHaveBeenCalledWith('X-Robots-Tag', 'noindex, nofollow');
  });
});
