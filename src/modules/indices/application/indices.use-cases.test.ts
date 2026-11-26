import { beforeEach, describe, expect, it } from 'vitest';
import { ValidationError } from '../../../shared/domain/errors';
import { FixedClock } from '../../../shared/infra/in-memory/doubles';
import { SERIES_INDICE, type PontoIndice } from '../domain/indice';
import { InMemoryIndicesRepository } from '../infra/database/in-memory-indices-repository';
import { InMemoryIndicesProvider } from '../infra/fonte/in-memory-indices-provider';
import { INTERVALO_ENTRE_BUSCAS_MS, ObterIndicesUseCase } from './obter-indices.use-case';
import type { IndicesProvider } from './ports';

/** o que a fonte "publicou" (o relógio está em 17/09/2026, São Paulo) */
const PUBLICADAS = {
  cdi: [
    { data: '2026-09-14', valor: 0.00055131 },
    { data: '2026-09-15', valor: 0.00055131 },
    { data: '2026-09-16', valor: 0.00055131 },
  ],
  selic: [
    { data: '2026-09-15', valor: 0.00055131 },
    { data: '2026-09-16', valor: 0.00055131 },
  ],
  ipca: [
    { data: '2026-08-01', valor: -0.0011 },
    { data: '2026-09-01', valor: 0.0048 },
  ],
};

let repo: InMemoryIndicesRepository;
let provider: InMemoryIndicesProvider;
let logs: Array<{ message: string; context: Record<string, unknown> }>;
let clock: FixedClock;
let obter: ObterIndicesUseCase;

const montar = (fonte: IndicesProvider, logger = { warn: (message: string, context: Record<string, unknown>) => logs.push({ message, context }) }) =>
  new ObterIndicesUseCase(repo, fonte, logger, clock);

beforeEach(() => {
  repo = new InMemoryIndicesRepository();
  provider = new InMemoryIndicesProvider(PUBLICADAS);
  logs = [];
  clock = new FixedClock('2026-09-17T12:00:00.000Z');
  obter = montar(provider);
});

const meiaHora = () => clock.advance(INTERVALO_ENTRE_BUSCAS_MS);

describe('ObterIndicesUseCase', () => {
  it('cache vazio: busca de `desde` até hoje (o IPCA desde o mês), guarda e responde do cache', async () => {
    const indices = await obter.execute({ desde: '2026-09-15' });

    expect(indices).toEqual({
      cdi: PUBLICADAS.cdi.slice(1),
      selic: PUBLICADAS.selic,
      ipca: [{ data: '2026-09-01', valor: 0.0048 }],
    });
    expect(provider.buscas).toEqual([
      { serie: 'cdi', de: '2026-09-15', ate: '2026-09-17' },
      { serie: 'selic', de: '2026-09-15', ate: '2026-09-17' },
      { serie: 'ipca', de: '2026-09-01', ate: '2026-09-17' },
    ]);
    expect(await repo.listSince('cdi', '2000-01-01')).toEqual(PUBLICADAS.cdi.slice(1));
  });

  it('dentro da meia hora, a segunda chamada não vai à fonte: responde do cache', async () => {
    const primeira = await obter.execute({ desde: '2026-09-15' });
    clock.advance(INTERVALO_ENTRE_BUSCAS_MS - 1);
    expect(await obter.execute({ desde: '2026-09-15' })).toEqual(primeira);
    expect(provider.buscas).toHaveLength(3);
  });

  it('passada a meia hora, busca só o que falta depois do último guardado — o miolo nunca de novo', async () => {
    await obter.execute({ desde: '2026-09-15' });
    meiaHora();
    provider.publicar('cdi', [{ data: '2026-09-17', valor: 0.00055132 }]);
    provider.buscas.length = 0;

    const indices = await obter.execute({ desde: '2026-09-15' });

    // o IPCA guardado é o de setembro: o de outubro só pode sair em outubro, então nem pede
    expect(provider.buscas).toEqual([
      { serie: 'cdi', de: '2026-09-17', ate: '2026-09-17' },
      { serie: 'selic', de: '2026-09-17', ate: '2026-09-17' },
    ]);
    expect(indices.cdi.map((p) => p.data)).toEqual(['2026-09-15', '2026-09-16', '2026-09-17']);
  });

  it('um `desde` mais antigo busca na hora — mesmo dentro da meia hora — só o trecho de antes', async () => {
    await obter.execute({ desde: '2026-09-15' });
    provider.buscas.length = 0;

    const indices = await obter.execute({ desde: '2026-09-14' });

    // o IPCA de 14/09 é o mesmo mês (já pedido): não busca
    expect(provider.buscas).toEqual([
      { serie: 'cdi', de: '2026-09-14', ate: '2026-09-14' },
      { serie: 'selic', de: '2026-09-14', ate: '2026-09-14' },
    ]);
    expect(indices.cdi.map((p) => p.data)).toEqual(['2026-09-14', '2026-09-15', '2026-09-16']);

    // pedido de novo, já tentado: não vai à fonte (a Selic não tem 14/09, e não adianta insistir)
    await obter.execute({ desde: '2026-09-14' });
    expect(provider.buscas).toHaveLength(2);
  });

  it('fonte fora do ar: registra no log, responde o que tem (vazio, sem nada) e só tenta de novo depois da meia hora', async () => {
    provider.foraDoAr = new Set(SERIES_INDICE);

    expect(await obter.execute({ desde: '2026-09-15' })).toEqual({ cdi: [], selic: [], ipca: [] });
    expect(logs.map((l) => l.context.serie)).toEqual(['cdi', 'selic', 'ipca']);
    expect(logs[0]).toMatchObject({
      message: expect.stringContaining('Não deu pra buscar o índice'),
      context: { de: '2026-09-15', ate: '2026-09-17', erro: { message: expect.stringContaining('fora do ar') } },
    });

    await obter.execute({ desde: '2026-09-15' });
    expect(provider.buscas).toHaveLength(3);
    expect(logs).toHaveLength(3);

    // voltou: na próxima meia hora, completa
    provider.foraDoAr.clear();
    meiaHora();
    expect((await obter.execute({ desde: '2026-09-15' })).cdi).toHaveLength(2);
  });

  it('com cache e a fonte fora do ar, responde o cache; uma série caída não atrapalha as outras', async () => {
    await repo.saveAll('cdi', [{ data: '2026-09-01', valor: 0.0005 }]);
    provider.foraDoAr = new Set(['cdi']);

    const indices = await obter.execute({ desde: '2026-09-01' });

    expect(indices.cdi).toEqual([{ data: '2026-09-01', valor: 0.0005 }]);
    expect(indices.selic).toEqual(PUBLICADAS.selic);
    expect(indices.ipca).toEqual([{ data: '2026-09-01', valor: 0.0048 }]);
    expect(logs.map((l) => l.context.serie)).toEqual(['cdi']);
  });

  it('o que a fonte manda fora do período, com data ou taxa estranha, não entra no cache', async () => {
    const fonte: IndicesProvider = {
      buscar: async (serie): Promise<PontoIndice[]> =>
        serie === 'cdi'
          ? [
              { data: '2026-09-15', valor: Number.NaN },
              { data: '2026-09-16', valor: 0.0005078799999999999 },
              { data: '2026-12-01', valor: 0.0005 },
              { data: '2026-09-31', valor: 0.0005 },
            ]
          : [],
    };
    const indices = await montar(fonte).execute({ desde: '2026-09-15' });
    expect(indices.cdi).toEqual([{ data: '2026-09-16', valor: 0.00050788 }]);
  });

  it('`desde` antes de 2000 vira 2000-01-01 — é isso que vai pra fonte', async () => {
    await obter.execute({ desde: '1994-07-01' });
    expect(provider.buscas.map((b) => b.de)).toEqual(['2000-01-01', '2000-01-01', '2000-01-01']);
  });

  it('`desde` depois de hoje, ou que não existe → ValidationError no campo, sem ir à fonte', async () => {
    await expect(obter.execute({ desde: '2026-09-18' })).rejects.toMatchObject({
      details: { desde: 'A data não pode ser depois de hoje' },
    });
    await expect(obter.execute({ desde: '2026-02-30' })).rejects.toBeInstanceOf(ValidationError);
    expect(provider.buscas).toEqual([]);
  });

  it('"hoje" é o de São Paulo: às 23h30 de lá (02h30 UTC do dia seguinte) ainda é o mesmo dia', async () => {
    clock.set('2026-09-18T02:30:00.000Z');
    await expect(obter.execute({ desde: '2026-09-18' })).rejects.toBeInstanceOf(ValidationError);
    await obter.execute({ desde: '2026-09-17' });
    expect(provider.buscas[0]).toEqual({ serie: 'cdi', de: '2026-09-17', ate: '2026-09-17' });
  });

  it('um log quebrado não derruba a resposta', async () => {
    provider.foraDoAr = new Set(SERIES_INDICE);
    const comLogQuebrado = montar(provider, {
      warn: () => {
        throw new Error('log fora do ar');
      },
    });
    await expect(comLogQuebrado.execute({ desde: '2026-09-15' })).resolves.toEqual({ cdi: [], selic: [], ipca: [] });
  });
});
