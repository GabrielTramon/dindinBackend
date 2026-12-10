/*
  O que o módulo precisa de fora: quem pode usar o alerta. Por enquanto ele é
  só das contas liberadas (ALERTAS_LIBERADOS, lista de e-mails no ambiente):
  mandar "ação X entrou na faixa" pra qualquer pessoa chega perto de
  recomendação de investimento, e a cota gratuita da brapi é de projeto
  pessoal. O main liga na configuração.
*/

export interface LiberacaoDosAlertas {
  /** o e-mail (já normalizado) pode usar o alerta? */
  liberado(email: string): boolean;
}
