import { PrismaService } from './prisma.service';

describe('PrismaService (Resiliência de Cold-Start)', () => {
  let service: PrismaService;

  beforeEach(() => {
    service = new PrismaService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('conecta na primeira tentativa quando o banco responde imediatamente', async () => {
    const connectSpy = jest.spyOn(service, '$connect').mockResolvedValue(undefined);

    await service.connectWithRetry(3, 0);

    expect(connectSpy).toHaveBeenCalledTimes(1);
  });

  it('faz retry em erro transitório P1001 e conclui na 3ª tentativa', async () => {
    const transientError = Object.assign(
      new Error("Can't reach database server at `db.prisma.io:5432`"),
      { errorCode: 'P1001' },
    );

    const connectSpy = jest
      .spyOn(service, '$connect')
      .mockRejectedValueOnce(transientError)
      .mockRejectedValueOnce(transientError)
      .mockResolvedValueOnce(undefined);

    await service.connectWithRetry(3, 0);

    expect(connectSpy).toHaveBeenCalledTimes(3);
  });

  it('não faz retry em erro não-transitório (ex: P1000 credencial inválida)', async () => {
    const authError = Object.assign(new Error('Authentication failed against database server'), {
      errorCode: 'P1000',
    });

    const connectSpy = jest.spyOn(service, '$connect').mockRejectedValueOnce(authError);

    await expect(service.connectWithRetry(3, 0)).rejects.toThrow(authError);
    expect(connectSpy).toHaveBeenCalledTimes(1);
  });

  it('relança o erro após esgotar todas as tentativas em falha P1001 persistente', async () => {
    const persistentError = Object.assign(
      new Error("Can't reach database server at `db.prisma.io:5432`"),
      { errorCode: 'P1001' },
    );

    const connectSpy = jest.spyOn(service, '$connect').mockRejectedValue(persistentError);

    await expect(service.connectWithRetry(3, 0)).rejects.toThrow(persistentError);
    expect(connectSpy).toHaveBeenCalledTimes(3);
  });
});
