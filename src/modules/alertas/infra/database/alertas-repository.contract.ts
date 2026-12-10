import { beforeEach, describe, expect, it } from 'vitest';
import { BusinessRuleError, ConflictError } from '../../../../shared/domain/errors';
import { AlertaDeAcoes, type ConfigDoAlerta } from '../../domain/alerta-de-acoes';
import type { AlertasRepository } from '../../domain/alertas-repository';

/*
  Contrato de AlertasRepository: o mesmo comportamento pra qualquer
  implementação. Roda contra a versão em memória
  (in-memory-alertas-repository.test.ts) e contra a do Prisma num Postgres de
  verdade (*.integration.test.ts).

  O harness entrega o repositório vazio e duas contas existentes
  (subscriberA, subscriberB); "conta-que-nao-existe" não existe.
*/

export interface AlertasRepositoryHarness {
  repo: AlertasRepository;
  subscriberA: string;
  subscriberB: string;
}

const CONFIG: ConfigDoAlerta = { notaMinima: 65, notaMaxima: 100, objetivo: 'dividendos', periodo: '1a', ativo: true };

const novo = (id: string, subscriberId: string, agora = '2026-12-10T12:00:00.000Z', config: Partial<ConfigDoAlerta> = {}) =>
  AlertaDeAcoes.criar({ id, subscriberId, config: { ...CONFIG, ...config }, agora: new Date(agora) });

export function describeAlertasRepositoryContract(nome: string, setup: () => Promise<AlertasRepositoryHarness>) {
  describe(`AlertasRepository — ${nome}`, () => {
    let h: AlertasRepositoryHarness;

    beforeEach(async () => {
      h = await setup();
    });

    it('grava e lê pela conta, com a escolha e o estado como estavam', async () => {
      const alerta = novo('alerta-1', h.subscriberA, '2026-12-10T12:00:00.000Z', { objetivo: 'valorizacao', periodo: '3m', notaMinima: 0, notaMaxima: 40 });
      alerta.registrarVarredura('2026-12-09', ['WEGE3', 'ABEV3']);
      await h.repo.save(alerta);

      const lido = await h.repo.findBySubscriber(h.subscriberA);
      expect(lido?.toSnapshot()).toEqual(alerta.toSnapshot());
      expect(await h.repo.findBySubscriber(h.subscriberB)).toBeNull();
    });

    it('um por conta: outro id pra mesma conta é conflito; conta que não existe é regra de negócio', async () => {
      await h.repo.save(novo('alerta-1', h.subscriberA));
      await expect(h.repo.save(novo('alerta-2', h.subscriberA))).rejects.toBeInstanceOf(ConflictError);
      await expect(h.repo.save(novo('alerta-3', 'conta-que-nao-existe'))).rejects.toBeInstanceOf(BusinessRuleError);
    });

    it('o save troca a escolha (e o naFaixa que ela zera), mas não o resto do estado da varredura', async () => {
      const alerta = novo('alerta-1', h.subscriberA);
      await h.repo.save(alerta);
      const daVarredura = (await h.repo.findBySubscriber(h.subscriberA))!;
      daVarredura.registrarVarredura('2026-12-10', ['PETR4']);
      expect(await h.repo.reservarVarredura('alerta-1', null, '2026-12-10')).toBe(true);
      await h.repo.salvarVarredura(daVarredura);

      // a tela, com a entidade lida ANTES da varredura, muda a faixa
      alerta.configurar({ ...CONFIG, notaMinima: 70 }, new Date('2026-12-10T13:00:00.000Z'));
      await h.repo.save(alerta);

      const lido = (await h.repo.findBySubscriber(h.subscriberA))!;
      expect(lido.notaMinima).toBe(70);
      expect(lido.naFaixa).toEqual([]);
      expect(lido.avisadosEm).toEqual({ PETR4: '2026-12-10' });
      expect(lido.ultimaVarredura).toBe('2026-12-10');
      expect(lido.atualizadoEm).toEqual(new Date('2026-12-10T13:00:00.000Z'));
      expect(lido.criadoEm).toEqual(new Date('2026-12-10T12:00:00.000Z'));
    });

    it('a varredura (reservar, salvar, liberar) não mexe no atualizadoEm: ele é de quando a pessoa mudou a escolha', async () => {
      const alerta = novo('alerta-1', h.subscriberA);
      await h.repo.save(alerta);
      const antes = (await h.repo.findBySubscriber(h.subscriberA))!.atualizadoEm;

      expect(await h.repo.reservarVarredura('alerta-1', null, '2026-12-10')).toBe(true);
      alerta.registrarVarredura('2026-12-10', ['PETR4']);
      await h.repo.salvarVarredura(alerta);
      expect((await h.repo.findBySubscriber(h.subscriberA))!.atualizadoEm).toEqual(antes);

      expect(await h.repo.reservarVarredura('alerta-1', '2026-12-10', '2026-12-11')).toBe(true);
      await h.repo.liberarVarredura('alerta-1', '2026-12-11', '2026-12-10');
      expect((await h.repo.findBySubscriber(h.subscriberA))!.atualizadoEm).toEqual(antes);
    });

    it('reservar a varredura é compare-and-set: só com a última de antes; liberar volta, se ninguém passou depois', async () => {
      await h.repo.save(novo('alerta-1', h.subscriberA));

      expect(await h.repo.reservarVarredura('alerta-1', '2026-12-09', '2026-12-10')).toBe(false);
      expect(await h.repo.reservarVarredura('alerta-1', null, '2026-12-10')).toBe(true);
      // a segunda execução do mesmo dia perde
      expect(await h.repo.reservarVarredura('alerta-1', null, '2026-12-10')).toBe(false);
      expect((await h.repo.findBySubscriber(h.subscriberA))!.ultimaVarredura).toBe('2026-12-10');

      await h.repo.liberarVarredura('alerta-1', '2026-12-10', null);
      expect((await h.repo.findBySubscriber(h.subscriberA))!.ultimaVarredura).toBeNull();
      // liberar o que não é mais a última não mexe
      expect(await h.repo.reservarVarredura('alerta-1', null, '2026-12-11')).toBe(true);
      await h.repo.liberarVarredura('alerta-1', '2026-12-10', null);
      expect((await h.repo.findBySubscriber(h.subscriberA))!.ultimaVarredura).toBe('2026-12-11');

      expect(await h.repo.reservarVarredura('nao-existe', null, '2026-12-10')).toBe(false);
    });

    it('só os ligados, por criação', async () => {
      await h.repo.save(novo('alerta-b', h.subscriberB, '2026-12-10T12:00:00.000Z'));
      await h.repo.save(novo('alerta-a', h.subscriberA, '2026-12-01T12:00:00.000Z'));
      expect((await h.repo.listAtivos()).map((a) => a.id)).toEqual(['alerta-a', 'alerta-b']);

      const b = (await h.repo.findBySubscriber(h.subscriberB))!;
      b.configurar({ ...b.config, ativo: false }, new Date('2026-12-10T13:00:00.000Z'));
      await h.repo.save(b);
      expect((await h.repo.listAtivos()).map((a) => a.id)).toEqual(['alerta-a']);
    });

    it('apaga só o da conta pedida; apagar o que não existe é ok', async () => {
      await h.repo.save(novo('alerta-a', h.subscriberA));
      await h.repo.save(novo('alerta-b', h.subscriberB));
      await h.repo.deleteBySubscriber(h.subscriberA);
      await h.repo.deleteBySubscriber(h.subscriberA);

      expect(await h.repo.findBySubscriber(h.subscriberA)).toBeNull();
      expect((await h.repo.findBySubscriber(h.subscriberB))?.id).toBe('alerta-b');
    });

    it('o que sai do repositório é cópia', async () => {
      await h.repo.save(novo('alerta-1', h.subscriberA));
      const lido = (await h.repo.findBySubscriber(h.subscriberA))!;
      lido.registrarVarredura('2026-12-10', ['VALE3']);
      expect((await h.repo.findBySubscriber(h.subscriberA))!.naFaixa).toEqual([]);
    });
  });
}
