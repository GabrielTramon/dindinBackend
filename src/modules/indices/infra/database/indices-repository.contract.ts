import { beforeEach, describe, expect, it } from 'vitest';
import { SERIES_INDICE, type PontoIndice } from '../../domain/indice';
import type { IndicesRepository } from '../../domain/indices-repository';

/*
  Contrato de IndicesRepository: o mesmo comportamento pra qualquer
  implementação. Roda contra a versão em memória
  (in-memory-indices-repository.test.ts) e contra a do Prisma num Postgres de
  verdade (*.integration.test.ts).

  Não é um arquivo .test.ts: é uma função que cada implementação chama. O cache
  é público (não tem dono): o harness só entrega o repositório, vazio.
*/

export interface IndicesRepositoryHarness {
  repo: IndicesRepository;
}

/** dias úteis seguidos a partir de 2020-01-01, pulando sábado e domingo */
function diasUteis(quantos: number): string[] {
  const dias: string[] = [];
  for (let d = new Date(Date.UTC(2020, 0, 1)); dias.length < quantos; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dias.push(d.toISOString().slice(0, 10));
  }
  return dias;
}

export function describeIndicesRepositoryContract(nome: string, setup: () => Promise<IndicesRepositoryHarness>) {
  describe(`IndicesRepository — ${nome}`, () => {
    let h: IndicesRepositoryHarness;

    beforeEach(async () => {
      h = await setup();
    });

    it('série nunca guardada: lista vazia e nem primeira nem última data', async () => {
      for (const serie of SERIES_INDICE) {
        expect(await h.repo.listSince(serie, '2000-01-01')).toEqual([]);
        expect(await h.repo.firstDate(serie)).toBeNull();
        expect(await h.repo.lastDate(serie)).toBeNull();
      }
    });

    it('volta em ordem de data, de `desde` em diante (inclusive), com as 10 casas e o sinal', async () => {
      const pontos: PontoIndice[] = [
        { data: '2026-11-25', valor: 0.00050788 },
        { data: '2026-11-19', valor: 0.1234567891 },
        { data: '2026-11-23', valor: -0.0032 },
        { data: '2026-11-24', valor: 0.0000000001 },
      ];
      await h.repo.saveAll('cdi', pontos);

      expect(await h.repo.listSince('cdi', '2000-01-01')).toEqual([
        { data: '2026-11-19', valor: 0.1234567891 },
        { data: '2026-11-23', valor: -0.0032 },
        { data: '2026-11-24', valor: 0.0000000001 },
        { data: '2026-11-25', valor: 0.00050788 },
      ]);
      expect((await h.repo.listSince('cdi', '2026-11-23')).map((p) => p.data)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25']);
      expect(await h.repo.listSince('cdi', '2026-11-26')).toEqual([]);
      expect(await h.repo.firstDate('cdi')).toBe('2026-11-19');
      expect(await h.repo.lastDate('cdi')).toBe('2026-11-25');
    });

    it('as séries não se misturam', async () => {
      await h.repo.saveAll('cdi', [{ data: '2026-11-25', valor: 0.00050788 }]);
      await h.repo.saveAll('selic', [{ data: '2026-11-25', valor: 0.00050799 }]);
      await h.repo.saveAll('ipca', [{ data: '2026-10-01', valor: 0.0014 }]);

      expect(await h.repo.listSince('cdi', '2000-01-01')).toEqual([{ data: '2026-11-25', valor: 0.00050788 }]);
      expect(await h.repo.listSince('selic', '2000-01-01')).toEqual([{ data: '2026-11-25', valor: 0.00050799 }]);
      expect(await h.repo.listSince('ipca', '2000-01-01')).toEqual([{ data: '2026-10-01', valor: 0.0014 }]);
      expect(await h.repo.firstDate('ipca')).toBe('2026-10-01');
    });

    it('idempotente: o mesmo dia de novo não duplica nem troca o valor guardado; no mesmo lote, vale o primeiro', async () => {
      await h.repo.saveAll('selic', [
        { data: '2026-11-24', valor: 0.00050788 },
        { data: '2026-11-24', valor: 0.9 },
      ]);
      await h.repo.saveAll('selic', [
        { data: '2026-11-24', valor: 0.5 },
        { data: '2026-11-25', valor: 0.00050788 },
      ]);
      await h.repo.saveAll('selic', [{ data: '2026-11-25', valor: 0.00050788 }]);

      expect(await h.repo.listSince('selic', '2000-01-01')).toEqual([
        { data: '2026-11-24', valor: 0.00050788 },
        { data: '2026-11-25', valor: 0.00050788 },
      ]);
    });

    it('datas de calendário voltam como foram (2000-01-03 e 2026-12-31), sem fuso no meio', async () => {
      await h.repo.saveAll('cdi', [
        { data: '2026-12-31', valor: 0.0005 },
        { data: '2000-01-03', valor: 0.00068318 },
      ]);
      expect(await h.repo.listSince('cdi', '2000-01-01')).toEqual([
        { data: '2000-01-03', valor: 0.00068318 },
        { data: '2026-12-31', valor: 0.0005 },
      ]);
      expect(await h.repo.firstDate('cdi')).toBe('2000-01-03');
      expect(await h.repo.lastDate('cdi')).toBe('2026-12-31');
    });

    it('lote grande (anos de dias úteis) grava inteiro, numa vez só', async () => {
      const dias = diasUteis(2_600);
      await h.repo.saveAll(
        'cdi',
        dias.map((data, i) => ({ data, valor: Number((0.0004 + i * 1e-9).toFixed(10)) })),
      );
      const lidos = await h.repo.listSince('cdi', '2000-01-01');
      expect(lidos).toHaveLength(2_600);
      expect(lidos[0]).toEqual({ data: dias[0], valor: 0.0004 });
      expect(lidos.at(-1)).toEqual({ data: dias.at(-1), valor: Number((0.0004 + 2_599 * 1e-9).toFixed(10)) });
      expect(await h.repo.lastDate('cdi')).toBe(dias.at(-1));
    });

    it('lista vazia não faz nada; o que sai do repositório é cópia', async () => {
      await expect(h.repo.saveAll('ipca', [])).resolves.toBeUndefined();
      await h.repo.saveAll('ipca', [{ data: '2026-10-01', valor: 0.0014 }]);

      const [lido] = await h.repo.listSince('ipca', '2026-01-01');
      lido!.valor = 99;
      expect(await h.repo.listSince('ipca', '2026-01-01')).toEqual([{ data: '2026-10-01', valor: 0.0014 }]);
    });
  });
}
