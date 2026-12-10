import type { VisaoDoAlerta } from '../../application/visao-do-alerta';

/** A resposta de GET e PUT /alertas/acoes: a escolha e a lista da última varredura. Nada interno (estado da varredura, ids). */
export function presentAlerta(visao: VisaoDoAlerta) {
  const { alerta, varredura } = visao;
  return {
    alerta: {
      notaMinima: alerta.notaMinima,
      notaMaxima: alerta.notaMaxima,
      objetivo: alerta.objetivo,
      periodo: alerta.periodo,
      ativo: alerta.ativo,
      salvo: alerta.salvo,
    },
    varredura: varredura && {
      data: varredura.data,
      cdi: varredura.cdi,
      ipca: varredura.ipca,
      comNota: varredura.comNota,
      naFaixa: varredura.naFaixa.map((a) => ({
        codigo: a.codigo,
        nome: a.nome,
        nota: a.nota,
        veredito: a.veredito,
        preco: a.preco,
      })),
    },
  };
}
