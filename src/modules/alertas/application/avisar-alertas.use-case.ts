import type { Clock, Mailer } from '../../../shared/application/ports';
import type { UseCase } from '../../../shared/application/use-case';
import { dataNoFuso } from '../../../shared/motor/datas';
import type { BolsaRepository } from '../../bolsa';
import type { SubscribersRepository } from '../../identidade';
import { notasDoDia } from '../domain/faixa';
import type { AlertasRepository } from '../domain/alertas-repository';
import { emailAcoesNaFaixa } from './emails/acoes-na-faixa';
import type { LiberacaoDosAlertas } from './ports';

/*
  Depois da varredura da bolsa do dia (módulo bolsa): pra cada alerta ligado,
  as ações que ENTRARAM na faixa viram um e-mail.

  Só roda com a varredura de HOJE concluída — o e-mail fala do fechamento do
  dia, nunca de um pregão velho. Só manda pra conta liberada, ativa e com
  e-mail confirmado (a mesma regra do e-mail mensal).

  Idempotente, como o job do check-in: a varredura do dia é reservada no
  alerta (compare-and-set em ultima_varredura) ANTES de mandar — duas
  execuções sobrepostas disputam a mesma linha e só uma envia. Se o envio
  falha, a reserva é desfeita (o estado do alerta não muda) e a próxima
  execução tenta de novo; o job segue pro próximo alerta.

  Nada roda em transactions.run: cada alerta é independente.
*/

export interface AvisarAlertasConfig {
  /** base do frontend: o link do e-mail leva pra `${appUrl}/conta/alertas` */
  appUrl: string;
}

export interface RelatorioDosAlertas {
  /** o dia (São Paulo) */
  data: string;
  /** false: não havia varredura concluída de hoje, e nada foi feito */
  varreduraDeHoje: boolean;
  /** alertas ligados olhados */
  alertas: number;
  /** e-mails entregues ao provedor */
  enviados: number;
  /** nada entrou na faixa (o estado foi gravado) */
  semNovidade: number;
  /** já tinham passado pela varredura de hoje (outra execução) */
  jaVistos: number;
  /** conta não liberada, inativa, sem e-mail confirmado ou excluída */
  pulados: number;
  /** o envio falhou (a próxima execução tenta de novo) */
  falhas: number;
}

export class AvisarAlertasUseCase implements UseCase<void, RelatorioDosAlertas> {
  constructor(
    private readonly alertas: AlertasRepository,
    private readonly subscribers: SubscribersRepository,
    private readonly bolsa: BolsaRepository,
    private readonly liberacao: LiberacaoDosAlertas,
    private readonly mailer: Mailer,
    private readonly clock: Clock,
    private readonly config: AvisarAlertasConfig,
  ) {}

  async execute(): Promise<RelatorioDosAlertas> {
    const hoje = dataNoFuso(this.clock.now());
    const r: RelatorioDosAlertas = {
      data: hoje,
      varreduraDeHoje: false,
      alertas: 0,
      enviados: 0,
      semNovidade: 0,
      jaVistos: 0,
      pulados: 0,
      falhas: 0,
    };

    const varredura = await this.bolsa.ultimaVarreduraConcluida();
    if (!varredura || varredura.data !== hoje) return r;
    r.varreduraDeHoje = true;
    const analises = await this.bolsa.listarAnalises();

    for (const alerta of await this.alertas.listAtivos()) {
      r.alertas++;
      const conta = await this.subscribers.findById(alerta.subscriberId);
      if (!conta || !conta.podeReceberEmail || !this.liberacao.liberado(conta.email)) {
        r.pulados++;
        continue;
      }
      const anterior = alerta.ultimaVarredura;
      // já passou por hoje, ou outra execução reservou entre a leitura e aqui
      if (anterior === varredura.data || !(await this.alertas.reservarVarredura(alerta.id, anterior, varredura.data))) {
        r.jaVistos++;
        continue;
      }

      const { naFaixa } = notasDoDia(analises, alerta.config, varredura);
      const entraram = new Set(alerta.registrarVarredura(varredura.data, naFaixa.map((a) => a.codigo)));
      if (entraram.size === 0) {
        await this.alertas.salvarVarredura(alerta);
        r.semNovidade++;
        continue;
      }

      try {
        await this.mailer.send(
          emailAcoesNaFaixa({
            para: conta.email,
            appUrl: this.config.appUrl,
            config: alerta.config,
            data: varredura.data,
            novas: naFaixa.filter((a) => entraram.has(a.codigo)),
            totalNaFaixa: naFaixa.length,
          }),
        );
      } catch {
        // o e-mail não saiu: sem desfazer a reserva, essas ações nunca seriam avisadas
        await this.alertas.liberarVarredura(alerta.id, varredura.data, anterior);
        r.falhas++;
        continue;
      }
      await this.alertas.salvarVarredura(alerta);
      r.enviados++;
    }
    return r;
  }
}
