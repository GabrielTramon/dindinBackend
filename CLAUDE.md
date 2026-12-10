# dindin — backend

API do dindin: planejador financeiro gratuito em pt-BR. Monólito modular com clean architecture sobre Express 5, Prisma 7 (Postgres) e TypeScript 7. O frontend (`../dindinFrontend`) funciona sozinho com localStorage; esta API é o que permite salvar o plano, receber o e-mail mensal e usar em mais de um aparelho.

## Comandos

- `yarn dev` (tsx watch) · `yarn build` · `yarn start`
- `yarn test` (vitest, rápido, sem banco) · `yarn typecheck` (inclui testes e `prisma/`)
- `yarn test:integration` — `*.integration.test.ts` contra Postgres 18 de verdade (PGlite em WASM, sem Docker nem senha; ver `src/test/test-database.ts`)
- `yarn motor:sync` / `yarn motor:check` — ver "Motor" abaixo
- `yarn prisma:generate` · `yarn prisma:deploy` · `yarn db:seed`
- `yarn db:check-migrations` — aplica `prisma/migrations` num PGlite e compara com o `schema.prisma` (sai com 1 e mostra o SQL). No Prisma 7 não existe `--shadow-database-url`: o script escreve um prisma config temporário com `datasource.shadowDatabaseUrl`
- `yarn job:abrir-check-ins` — o job do dia 1 (`src/main/jobs/`); agendar depois das 03:00 UTC
- Antes de entregar: `yarn typecheck && yarn test && yarn test:integration && yarn build && yarn motor:check && yarn db:check-migrations`
- CLIs sempre via `npx` — o shim do Yarn 1 quebra com o espaço no caminho do usuário. `yarn add` e `yarn <script>` funcionam.
- Subir sem banco: `PERSISTENCIA=memoria JWT_SECRET=<32+ chars> yarn dev`. Os e-mails ("Confirme seu e-mail", "Criar uma senha nova") aparecem no terminal com o link (`EMAIL_PROVEDOR=console`). Pra testar à mão sem mexer na API de ninguém, suba noutra porta (`PORT=3702`).

## Arquitetura

```
src/
  main/                 composição: config, container, routes, tarefas, app, server, jobs — o ÚNICO lugar que escolhe implementações
  shared/
    domain/             errors (AppError e subclasses), guards
    application/        ports (Clock, IdGenerator, TransactionManager, AuthTokenService, SecureTokenGenerator, PasswordHasher, Mailer), pagination, use-case
    infra/              database (PrismaDatabase + transação via AsyncLocalStorage), http, security, mail, system, in-memory (dublês)
    motor/              GERADO a partir do frontend. Não edite.
  modules/<modulo>/
    index.ts            API pública: SÓ contratos (entidades, interfaces de repositório, tipos, constantes)
    infra.ts            adaptadores + create<Modulo>Module(deps) — só o main (e testes) importam
    domain/             entidade(s) + interface do repositório
    application/        casos de uso (um por arquivo) + ports.ts (o que o módulo precisa de fora)
    infra/database/     mapper, Prisma<X>Repository, InMemory<X>Repository, <x>-repository.contract.ts
    infra/http/         <modulo>.routes.ts, <modulo>.schemas.ts, <x>.presenter.ts
  test/kit.ts           createTestKit(): portas em memória + app com o pipeline de produção
  test/e2e-fluxo.ts     o fluxo ponta a ponta com a composição real (main), rodado em memória e no Postgres
```

**Módulo de referência: `modules/categorias`.** Todo módulo novo segue a mesma forma, os mesmos nomes de arquivo e o mesmo estilo de teste.

### Regra de dependência

- `domain` não importa nada de `application` nem `infra`. Pode importar `shared/domain` e `shared/motor`.
- `application` importa `domain` e `shared/application`. Nunca Express, Prisma ou zod de HTTP.
- `infra` implementa as interfaces de `domain`/`application`.
- **Entre módulos, só pelo `index.ts`** (`import type { CategoriasRepository } from '../../categorias'`). Nunca `../../categorias/infra/...` nem `../../categorias/domain/...`.
  - Exceção só pra **teste** (`*.test.ts`, `*.contract.ts`, `src/test/`): pode importar o `infra.ts` do vizinho (`../../categorias/infra`) pra usar o repositório em memória ou Prisma de verdade — nunca o interior dele, e só nas arestas do grafo. Prefira isso a um dublê local do repositório do vizinho (dublê fora de `*.test.ts` ainda entra no `dist`).
  - `main/` usa módulos só pelo `index.ts` ou pelo `infra.ts`.
- O grafo não tem ciclo:
  ```
  identidade, categorias, dividas, metas, planos, organizacao, investimentos, indices, bolsa → (nenhum módulo)
  gastos-fixos → categorias
  perfil       → categorias, gastos-fixos, dividas
  check-ins    → planos, identidade
  alertas      → bolsa, identidade
  privacidade  → todos menos indices e bolsa (públicos); organizacao, investimentos e alertas inclusive
  ```
  Quando um módulo precisa de algo de outro sem poder importá-lo, ele declara uma porta em `application/ports.ts` e o main liga:
  - `gastos-fixos` e `dividas` perguntam se o perfil existe via `PerfilGateway` (perfil depende deles, então não podem importar perfil);
  - `planos` recebe o perfil completo no formato do motor via `PerfilDoMotorReader`, ligado ao `CarregarPerfilDoMotorUseCase` de `perfil`.
- **Tudo isso é verificado por `src/test/architecture.test.ts`** (roda no `yarn test`). Módulo novo ou aresta nova: atualize o `GRAFO` de lá e este diagrama juntos.

### Campos novos no perfil (a lição de 18/09/2026)

O perfil ganhou renda informada, salário bruto, dependentes, competência da tabela, ritmo, aporte escolhido e meta — todos **opcionais**. Opcional é o modo mais fácil de perder dado em silêncio aqui, porque o projeto copia campo a campo de propósito e o TypeScript não acusa a falta:

- São **oito** listas entre o corpo HTTP e o banco: `Perfil.criar`, `validar`, `atualizar`, `toDados`, o mapper (ida e volta), `salvarPerfilBody`/`atualizarPerfilBody`, as rotas, os dois presenters e `SincronizarPerfilCompletoUseCase`. Esquecer uma delas = 200 mudo, escolha perdida no F5, ou exportação LGPD incompleta.
- No domínio, ausente é **`undefined`, nunca `null`**, e `toDados`/`toSnapshot` **omitem a chave**: é isso que mantém o `inputSnap` de quem já tem plano idêntico ao de antes. No mapper, a ida usa spread condicional (`?? undefined` deixaria a chave presente) e a volta usa `?? null` (é o null que apaga a coluna).
- **PUT substitui, PATCH mescla.** `Perfil.substituir` apaga opcional ausente — sem isso a escolha ficaria gravada pra sempre. Limpar um campo é o PUT sem ele.
- O que prova tudo isso é o contrato do repositório (roda em memória e no Postgres) mais o passo do e2e que vai do PATCH até o `inputSnap` da versão gravada.
- **Meta**: um objeto só, em colunas do `Profile` (`meta_tipo`, `meta_nome`, `meta_valor_alvo`) + `meta_guardados` (JSONB, desde 25/09/2026): os **potes** do que a pessoa JÁ tem guardado e pôs na meta (`meta.guardados`, `[{ id, nome, valor, rendimentoMensal? }]`, até 4). Ausente = não respondeu; `[]` = "é a minha reserva" — os dois voltam como entraram. Validados pelo `metaSchema` do motor + 2 casas no valor e 4 no rendimento; **sem trava contra o `guardado`** (o motor limita na leitura, `guardadoNaMetaEfetivo`). Vivem dentro da meta: PATCH com `meta` troca a meta inteira (sem `guardados` = sem potes) e meta ausente grava a coluna como NULL (`Prisma.DbNull`). A exportação LGPD leva os potes **sem o id** (no perfil e na entrada/resultado de cada versão do plano), como os grupos.

### Vales e 13º (28/09/2026): só no motor, ainda não no perfil gravado

O `Perfil` do motor ganhou `beneficios` (vales: `[{ tipo, nome?, valor }]`) e `decimoTerceiro` (boolean) — ver dindinFrontend/CLAUDE.md, "Vales e 13º". **O módulo `perfil` ainda não grava nenhum dos dois**: hoje o frontend não manda o perfil pra API, então nada se perde. Quando mandar, são as oito listas da seção acima + uma migration (`beneficios` JSONB, `decimo_terceiro` boolean, os dois NULL sem DEFAULT). Plano gerado no servidor não conta o 13º nos prazos enquanto `gerarPlano` não receber `{ hoje }` (o `Clock`).

A categoria `refeicao` ("Refeição fora", o gasto que o VR paga) entrou pela migration `20260928000000_categoria_refeicao`. Os testes contam o catálogo por `CATEGORIAS.length`, nunca por número fixo.

### Investimentos (26/11/2026): só com conta

O painel de investimentos mora só na API (decisão do dono): módulo `investimentos`, rotas em `/investimentos` (ver o README), todas com sessão.

- **Agregado**: `Investimento` (dados descritivos) com as operações (`lancamentos`: compra, venda, provento) e as cotações (uma por dia) DENTRO dele — sem repositório próprio, e toda mudança devolve o investimento inteiro. Cada método monta o estado candidato, confere tudo e só então troca o estado. Banco: `investimentos` + `lancamentos_investimento` + `cotacoes_investimento` (ON DELETE CASCADE em `investimento_id`); o `save` regrava as três numa transação.
- **Compare-and-set em `versao`**: a entidade guarda a versão em que foi LIDA (0 quando é nova) e nunca muda; o `save` faz `updateMany({ where: { id, subscriberId, versao } })` e sobe 1. Count 0 → a linha diz por quê: da pessoa = 409 "Esse investimento mudou em outra aba ou aparelho…"; de outra pessoa = 409 de id em uso; lida e apagada no meio = 409 (não ressuscita). Os casos de uso fazem ler → mudar → gravar dentro de `transactions.run` e **não tentam de novo sozinhos**.
- **Regras do motor** (`shared/motor/investimentos.ts`, as mesmas da tela): `dadosInvestimentoSchema`, `lancamentoSchemaDe(classe)`, `cotacaoSchemaDe(classe)`, `erroDeDataNoFuturo`, `conferirSequencia`, `emOrdem`, os limites. Vale o valor que o motor devolve (código em maiúsculas, nomes aparados, "" = ausente). Erro de campo é 400 com TODAS as mensagens (`FieldErrors`/`validateAll` de `shared/domain/guards`); na criação, os campos da primeira operação e da cotação vêm com prefixo (`lancamento.quantidade`, `cotacao.valor`). Sequência que não fecha e troca de classe entre modos (cotas ↔ valor) são 422. `hoje` = `dataNoFuso(clock.now())` (São Paulo), calculado no caso de uso.
- **Em que dias rende** (`rendeEm`, 27/11/2026, pedido do dono: "se rende todos os dias, se é só dia útil"): `uteis` | `corridos`, coluna `rende_em` (enum `dias_que_rende`, migration `20261127000000_rende_em`). NULL = dias úteis, o que já estava gravado rende igual; a API devolve `null`. Só existe com taxa (o motor recusa sem indexador, e o Tesouro só aceita dia útil); no PATCH, tirar o indexador leva o `rendeEm` junto (a entidade limpa, em vez de recusar). A conta de cada um mora no motor (`carteira.ts`); a API só guarda a resposta. A classe `outro` passou a aceitar taxa (uma conta que rende % do CDI), e renda fixa ganhou o subtipo `conta` ("Conta que rende") — `subtipo` é TEXT, sem migration.
- **Datas de calendário**: operação, cotação e vencimento são colunas `DATE` e "AAAA-MM-DD" no domínio; a conversão mora só em `shared/infra/database/date-only.ts` (ida e volta pela meia-noite UTC; o teste de integração confere a coluna crua).
- **Ordem**: investimentos por criação (`criadoEm`, depois id); operações pela `emOrdem` do motor, aplicada no mapper (não no ORDER BY); cotações por data.
- **LGPD**: a exportação leva os investimentos sem ids nem versão, com `null` nos opcionais; a exclusão apaga os investimentos (operações e cotações junto) logo antes do subscriber.

### Índices oficiais (26/11/2026): CDI, Selic e IPCA

Módulo `indices`, `GET /indices?desde=` (com sessão): as séries que fazem a renda fixa pós-fixada render na carteira (`Indices` de `motor/carteira.ts`), com a taxa em **fração** (CDI e Selic ao dia, IPCA ao mês no dia 1º).

- **Cache no banco é a resposta**: tabela `indices_economicos` (PK `serie, data`; `valor` Decimal(14,10)), repositório com `listSince`, `firstDate`, `lastDate` e `saveAll` (idempotente: `createMany` + `skipDuplicates` = ON CONFLICT DO NOTHING, numa transação — buraco no meio nunca seria buscado de novo). A rota nunca depende do Banco Central estar no ar.
- **Fonte = porta `IndicesProvider`** (`indices/application/ports.ts`), escolhida no container por `INDICES_PROVEDOR`: `bcb` (`BcbIndicesProvider`: API SGS, séries 12/11/433, fetch nativo com 10 s de tempo limite, janelas de até 9 anos porque mais de 10 dá 406, 404 "Value(s) not found" = período sem dado) ou `nenhum` (`SemIndicesProvider`). É serviço trocável (`overrides.indicesProvider`): o e2e usa o `InMemoryIndicesProvider`. **Nenhum teste bate no Banco Central de verdade** — e com `NODE_ENV=test` o padrão já é `nenhum`.
- **`ObterIndicesUseCase`** busca só o que falta (antes do primeiro dado guardado até o `desde`; depois do último até hoje), no máximo uma vez por série a cada 30 min por processo (a hora fica no caso de uso, um por processo; os testes adiantam o `Clock`), com uma exceção: `desde` mais antigo do que o já pedido nessa meia hora busca na hora, só o trecho de antes. Fonte falhou → log (`IndicesLogger`) e a série volta com o que tem. O que a fonte devolve passa por `pontosParaGuardar` (período, data que existe, IPCA no dia 1º, taxa plausível, 10 casas) antes do cache.
- `desde` antes de 2000-01-01 vale 2000-01-01; depois de hoje (`dataNoFuso`) é 400. `Cache-Control: private, max-age=3600` só na resposta 200.
- Dado público: fora da exportação LGPD e da exclusão de conta, e o grafo é `indices → (nenhum)`.

### Alerta de ações (10/12/2026): e-mail quando uma ação entra na faixa de nota

Pedido do dono: ser avisado por e-mail quando uma ação da B3 fica com a nota da calculadora (`/calculadoras/analise-de-acoes` do front) entre X e Y, sem estourar a cota da brapi (1.000 pedidos/mês, dividida com o site). Dois módulos e um job:

- **`bolsa`** (dado público, grafo `→ nenhum`; uma rota pública, ver abaixo): `AtualizarBolsaUseCase` = a varredura do dia. 1 pedido traz a lista da B3 inteira (`/quote/list`: fechamento e volume de ~760 papéis, ~360 ações/units); as com volume financeiro médio ≥ R$ 1 mi (~160) entram no rodízio dos fundamentos (`filaDeFundamentos`: nunca buscadas primeiro, depois as de mais de 30 dias; até 20/dia; limite/token/plano para o rodízio). Total ~180 pedidos/mês, teto `ALERTAS_COTA_MENSAL` contado em `bolsa_varreduras.pedidos`. A análise do dia sai de `dadosDaBrapi(acaoDoDia(...))`: `acaoDoDia` remonta a resposta da brapi a partir do guardado (P/L × razão de preço, DY ÷ razão, 52 semanas alargadas, histórico dos fechamentos guardados) — no dia da busca dá EXATAMENTE a nota da calculadora (teste em `bolsa.test.ts`). Sem pregão = ≥ 90% dos fechamentos iguais aos da sessão anterior. Tabelas `bolsa_cotacoes` (120 dias), `bolsa_fundamentos` (JSONB da brapi sem as velas), `bolsa_analises` (trocadas inteiras a cada varredura), `bolsa_varreduras`. Fontes = portas: `BrapiFonteDaBolsa` / `SemFonteDaBolsa` / `InMemoryFonteDaBolsa` e `BcbFonteDeJuros` (séries 4389 e 13522, as da calculadora) / `SemFonteDeJuros` / `InMemoryFonteDeJuros`. **Nenhum teste bate na brapi nem no Banco Central.**
- **`GET /bolsa/notas`** (10/12/2026, o "Filtrar por nota e DY" da calculadora; pública, sem sessão): `ListarNotasDaBolsaUseCase` lê a última varredura concluída e `notasDaBolsa` (`bolsa/domain/notas.ts`) dá a nota de cada ação com o foco e o período pedidos (30d/3m/1a; os de anos são só da calculadora). Responde **só** `{ codigo, nome, nota, dy }` por ação, sem veredito: os termos da brapi proíbem servir os dados dela como espelho, e o rótulo numa lista aberta viraria recomendação (decisão do dono). `entradaDaAnalise` (os números da ação → a entrada da calculadora) mudou do `alertas` pra cá, e o `alertas/domain/faixa.ts` a reexporta: o alerta e o filtro dão a mesma nota. Cache `public, max-age=300, s-maxage=3600, stale-while-revalidate=86400` (a varredura muda uma vez por dia útil). Rota montada pelo `createNotasDaBolsaModule` (`bolsa/infra.ts`).
- **Períodos do motor**: o `PeriodoDoPreco` do motor ganhou `5a`, `10a` e `tudo` (só a calculadora tem a série de anos). O alerta e a varredura continuam em 30d/3m/1a: o `alerta.mapper.ts` recusa os outros (`periodoToDb`) e o e-mail tem o nome de todos.
- **`alertas`** (`→ bolsa, identidade`): `AlertaDeAcoes` (um por conta: faixa 0–100, objetivo, período, ativo; `naFaixa`, `avisadosEm`, `ultimaVarredura`). `registrarVarredura` devolve só o que ENTROU na faixa e não foi avisado nos últimos 7 dias. `AvisarAlertasUseCase` reserva cada alerta por compare-and-set em `ultima_varredura` (o padrão do `claimSend` do check-in), manda e grava, ou libera se o e-mail falhou. Rotas `/alertas/acoes` (GET/PUT/DELETE) só pra `ALERTAS_LIBERADOS` (porta `LiberacaoDosAlertas`, ligada no container); o DELETE não exige liberação.
- **Job**: `jobs.alertasDeAcoes` = varredura + avisos. Roda pela Vercel Cron (`vercel.json`: dia útil 22:00 UTC) em `GET /api/v1/tarefas/alertas-de-acoes` (`main/tarefas.ts`: só com `CRON_SECRET`, Bearer comparado com `timingSafeEqual` sobre o hash) ou pelo CLI `yarn job:alertas-de-acoes`. O check-in do dia 1 ganhou a mesma rota (`/tarefas/abrir-check-ins`, `30 3 1 * *`): antes não era agendado em lugar nenhum.
- **LGPD**: o alerta entra na exportação (`alertaDeAcoes`, sem id) e é apagado antes do subscriber. A bolsa é pública: fica.
- Nada disso é obrigatório no boot: sem `BRAPI_TOKEN` a varredura responde `sem-fonte`, sem `ALERTAS_LIBERADOS` todo mundo leva 403, sem `CRON_SECRET` não há `/tarefas`.

### Nomes

- **Vocabulário do negócio em pt-BR**: `Categoria`, `Perfil`, `GastoFixo`, `Meta`, `renomear`, `consumirLinkMagico`, `CriarCategoriaPersonalizadaUseCase`.
- **Palavras de padrão técnico em inglês**: `Repository`, `UseCase`, `Mapper`, `Presenter`, métodos de repositório (`findById`, `save`, `listBySubscriber`, `deleteAllBySubscriber`), portas (`Clock`, `Mailer`), erros (`NotFoundError`).
- Props das entidades usam os nomes de campo do `schema.prisma` (exceção documentada: `Subscriber.tokenHash` ↔ coluna `token`; `subscriberId` ↔ `profileId` em gastos e dívidas).
- Arquivos em kebab-case: `renomear-categoria.use-case.ts`, `prisma-categorias-repository.ts`.
- Estilo: aspas simples, ponto e vírgula, 2 espaços. Comentário explica o porquê, em pt-BR.

### Entidades

- Construtor privado. `criar(...)` valida invariantes; `restaurar(props)` reconstrói do banco sem validar.
- Getters pros campos; métodos com nome de comportamento pra mudar estado. Nada de setter.
- `restaurar` e `toSnapshot` usam `structuredClone` (cópia profunda: Date e objetos aninhados inclusive).
- `atualizar(dados)` monta o objeto validado **campo a campo**. Nunca espalhe a entrada (`{...dados}`): uma chave extra vinda do chamador (`subscriberId`, `id`) trocaria o dono.
- Quando o motor já tem a regra (`shared/motor/schema.ts`), valide COM o schema do motor (`validateField(perfilSchema.shape.idade, …)`) — mesmos limites e mensagens do frontend.
- **Dinheiro**: `isValidMoney` / `ensureMoneyPrecision` / `hasAtMostDecimals` de `shared/domain/guards`. No máximo 2 casas (taxa: 4). **Nunca** `Math.round(v * 100) === v * 100` — erro de ponto flutuante recusava 13% dos valores válidos (R$ 19,99). O motor não limita casas; a entidade limita, senão o Decimal do banco arredonda calado e a memória diverge.
- Datas vêm de fora (`agora: Date`), nunca `new Date()` dentro do domínio.

### Casos de uso

- Classe `<Acao>UseCase implements UseCase<Input, Output>`, dependências no construtor (interfaces), um `execute`.
- Recebem `subscriberId` do chamador e **nunca** confiam em id de dono vindo do corpo.
- Recurso de outra pessoa responde `NotFoundError` (igual a inexistente — não confirma que o id existe).
- Escrita em mais de um repositório → `transactions.run(async () => { ... })`.
- **Dentro de `run`, nunca capture erro de banco e siga**: no Postgres, depois de qualquer erro a transação fica abortada (25P02) e toda consulta seguinte falha — a memória não mostra isso. Pra tentar de novo (ex.: versão concorrente), repita o `run` inteiro.
- "Uso único" e "não duplicar sob concorrência" não se garantem com ler-e-depois-gravar: use o método compare-and-set do repositório (`saveMagicLinkConsumption`, `savePasswordReset`, `claimSend`) ou a constraint do banco.
- Lançam `AppError` (`ValidationError` 400, `UnauthorizedError` 401, `ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `BusinessRuleError` 422). Mensagem em pt-BR pronta pra tela; `details` por campo quando fizer sentido.
- Não mutam a entidade antes de terminar as checagens que podem falhar.

### Repositórios

- Todo repositório tem **três** arquivos: interface (domain), Prisma, em memória — e um **contrato** (`<x>-repository.contract.ts`) rodado contra a versão em memória (`in-memory-<x>-repository.test.ts`) e, quando há banco, contra a Prisma (`*.integration.test.ts`).
- Métodos que recebem `subscriberId` filtram por ele. Não existe `findById(id)` sem dono em recurso privado.
- Prisma: pegue o cliente com `this.db.client` a cada operação (pode ser a transação em andamento). Converta violações com `prisma-errors.ts`: unique → `ConflictError`, FK → `ConflictError`/`BusinessRuleError`, not found em delete → ignore.
- Enums: banco MAIÚSCULO (`CASA`), domínio e API minúsculo (`casa`), convertidos no mapper. Dinheiro: `Decimal` ⇄ `number` via `shared/infra/database/decimal.ts`.
- **Não use `equals` + `mode: 'insensitive'`** do Prisma: vira `ILIKE` sem escapar curinga ("C%" casou com "Clube", provado). Compare em JS quando o conjunto é pequeno, ou normalize numa coluna.
- `replaceAll` (troca a lista inteira do perfil) trava a linha do perfil antes do delete — `SELECT 1 FROM profiles WHERE subscriber_id = $1 FOR NO KEY UPDATE` — dentro de `this.db.transaction(...)`. Sem isso, dois PUTs simultâneos somam as listas (provado em Postgres real).
- Paginação: decodifique o cursor com `decodeIntCursor` / `decodeCursor(c, validador)` de `shared/application/pagination`. Cursor lixo vira 400, nunca `NaN` no banco.
- Ordem com empate (mesmo `criadoEm` depois de `replaceAll`): desempate por `id` nas duas implementações.
- Em memória: guarda **`structuredClone`** do snapshot, devolve instâncias novas via `restaurar`, emula unique/FK que o caso de uso depende (inclusive em operações em lote, "todas ou nenhuma"), ordena igual à consulta Prisma. Dependência de outro repositório entra por callback no construtor (ex.: `isInUse`), ligado pelo container.

### HTTP

- Router por módulo, montado em `/api/v1`, com caminhos completos (`/perfil/gastos-fixos/:id`).
- Handler: `parseParams`/`parseBody`/`parseQuery` (zod) → caso de uso → presenter. Sem regra de negócio no handler. Express 5 já repassa exceção assíncrona pro error handler — não use try/catch pra responder erro.
- Autenticação: `deps.auth.requireAuth` ou `optionalAuth`; dono via `authOf(req).subscriberId`. Os dois conferem se a conta ainda existe (conta excluída = 401) e `optionalAuth` já manda `Vary: Authorization` — rota pública com `Cache-Control: public` precisa dele.
- Recurso que referencia outro por id vindo do cliente (gasto → categoria) confere que o referenciado é visível pra pessoa (`categoria.ehVisivelPara(subscriberId)`), senão 404. A FK do banco não impede apontar pra categoria de outra pessoa.
- Schema HTTP confere formato e tetos; regra fica no domínio.
- JSON de resposta em camelCase pt-BR, enums minúsculos, datas ISO. Lista: `{ items, nextCursor? }`. Criação: `201` + `Location`. Exclusão: `204`.
- Erro sempre `{ error: { code, message, details?, requestId } }`.
- Presenter nunca expõe `subscriberId`, hash de token nem campo interno.

### Testes

- `yarn test` roda sem banco: domínio, casos de uso (repositórios em memória), contratos em memória e HTTP (supertest em `createTestKit().app(...)`).
- Relógio fixo (`FixedClock`), ids sequenciais (`SequentialIdGenerator`), e-mail em memória (`InMemoryMailer`). Nada de `vi.useFakeTimers` pra data de negócio.
- Todo endpoint testa: sucesso, sem token (401), recurso de outra pessoa (404), entrada inválida (400) e a regra principal de negócio. Termine o arquivo de rotas conferindo `kit.unexpectedErrors` vazio.
- **Integração** (`yarn test:integration`): todo `Prisma<X>Repository` roda a MESMA suíte de contrato da versão em memória, num `prisma-<x>-repository.integration.test.ts` (modelo: `modules/categorias/infra/database/`). Um banco por arquivo (`startTestDatabase` no `beforeAll`), `db.reset()` antes de cada teste (o harness do contrato chama), `src/test/fixtures.ts` pra linhas que só satisfazem FK.
- PGlite é **uma sessão só**: não reproduz concorrência (corridas, locks, isolamento). Teste de corrida não vai em integração; documente a garantia no código e confie na constraint do banco.
- **Ponta a ponta** (`src/test/e2e-fluxo.ts`): a composição real (`loadConfig` → `createContainer(config, { mailer, clock })` → `createApp` + `mountModules`), rodada em `e2e.test.ts` (memória) e `e2e.integration.test.ts` (Prisma sobre `startTestDatabase().url`). Endpoint ou ligação nova no main: acrescente um passo ao fluxo, não um e2e paralelo.

## Motor

`src/shared/motor/` é cópia de `dindinFrontend/src/domain` + `src/lib/format.ts`, gerada por `yarn motor:sync` (com os testes). É o que permite gerar o plano no servidor sem confiar no cliente. **Não edite aqui**: mude no frontend e sincronize. `yarn motor:check` falha se as cópias divergirem — rode no CI.

## Autenticação: conta com e-mail e senha (desde 24/09/2026)

A conta é grátis e opcional — o app inteiro funciona sem ela, com o plano no navegador. Ela serve pra baixar o PDF do plano (o frontend confere a sessão com um `GET /me` novo antes de liberar), salvar no servidor e receber o e-mail mensal. O login por link mágico (sem senha) saiu: `POST /auth/link-magico` responde 404.

**A conta só passa a valer quando o e-mail é confirmado (desde 14/10/2026, pedido do dono).** O cadastro grava a conta PENDENTE (`emailVerificadoEm` null) e manda o link; não abre sessão. O entrar de conta pendente responde 403 `EMAIL_NAO_CONFIRMADO` (`EmailNaoConfirmadoError`), e só depois da senha conferida — sem a senha, é o 401 de sempre e nada revela que o e-mail tem conta. O link (`/auth/verificar`) confirma e já entra; o "Criar uma senha nova" também confirma. Conta antiga não confirmada, de antes da regra, cai no mesmo 403 e usa o reenvio.

| Rota | O que faz |
| --- | --- |
| `POST /auth/cadastrar` `{ email, senha }` | `CadastrarComSenhaUseCase`: grava a conta PENDENTE com o hash e manda o "Confirme seu e-mail" (`/entrar#token=`, `LINK_CONFIRMACAO_HORAS`, padrão 48); responde **202 `{ email, message }` sem sessão**. E-mail de conta confirmada — inclusive conta antiga, sem senha — é 409; corrida no UNIQUE também. E-mail de conta pendente: **o último cadastro vale** (senha nova por `savePassword`, link novo; o de antes deixa de valer), menos dentro de 60 s do último link, quando nada muda (nem a senha) — senão o link já na caixa de entrada ativaria a conta com a senha de outra pessoa. Falha no envio anula o link e vira 500 (sem o e-mail não há como a conta valer); a próxima tentativa manda na hora |
| `POST /auth/reenviar-confirmacao` `{ email }` | `ReenviarConfirmacaoUseCase`: o "Confirme seu e-mail" de novo, só pra conta pendente. Mesmo desenho do esqueci-senha: 202 com a mesma frase, busca e envio depois da resposta, 60 s por endereço, senha não muda |
| `POST /auth/entrar` `{ email, senha }` | `EntrarComSenhaUseCase`: e-mail sem conta, senha errada e conta sem senha dão o MESMO 401 "E-mail ou senha incorretos." — e sem conta/sem senha roda um verify contra um hash "de mentira" (gerado uma vez por processo), pro tempo não revelar quem tem conta. **Senha certa de conta não confirmada: 403 `EMAIL_NAO_CONFIRMADO`** (a tela oferece o reenvio) |
| `POST /auth/esqueci-senha` `{ email }` | `SolicitarRedefinicaoDeSenhaUseCase`: valida o e-mail (400) e responde 202 com a mesma frase **sem esperar nada**: a busca da conta, a gravação do link e o envio do "Criar uma senha nova" (`/redefinir-senha#token=`, `LINK_MAGICO_MINUTOS`, padrão 15) rodam depois da resposta (`BackgroundJobs`). Assim o tempo e o status não dizem quem tem conta (antes, com conta esperava o banco e o provedor, e provedor fora do ar virava 500 só pra quem tinha conta). Sem reenvio se o último link do endereço saiu há menos de 60 s. Envio que falhou anula o link e vai pro log da tarefa |
| `POST /auth/redefinir-senha` `{ token, senha }` | `RedefinirSenhaUseCase`: só aceita o link de senha nova. Grava a senha, confirma o e-mail e gasta o link numa escrita só (`savePasswordReset`, compare-and-set) e devolve a sessão — as sessões de antes caem (`versaoSessao`). Senha fora da regra é 400 e NÃO gasta o link |
| `POST /auth/verificar` `{ token }` | `VerificarLinkMagicoUseCase`: só o link do "Confirme seu e-mail" (o de senha nova aqui é 401: seria entrar sem senha). Confirma e abre sessão (`saveMagicLinkConsumption`) |
| `POST /me/senha` `{ senhaAtual?, senhaNova }` | `TrocarSenhaUseCase`: **200 com uma sessão nova** (`{ accessToken, expiresAt, subscriber }`, `no-store`): a senha nova derruba TODAS as sessões de antes, a do pedido inclusive, e o cliente troca o token guardado por este. Senha atual errada/ausente é **400** em `details.senhaAtual`, NUNCA 401 (o front trata 401 como sessão vencida). `senhaAtual` só é dispensada na conta antiga, sem senha |
| `GET /me` | a conta + `temSenha` (a página da conta decide entre "Trocar senha" e "Criar senha") |

- **Senha**: 8 a 128 caracteres (unidades UTF-16, como o `maxLength` do navegador), só espaços não vale. Regras e mensagens em `identidade/domain/senha.ts`, IGUAIS às do frontend. **Nunca trimada nem normalizada** — só validada; o e-mail continua passando por `normalizarEmail`. No entrar, só "não vazia" e o teto de 128 (se o mínimo subir um dia, quem já tem senha continua entrando).
- **Hash**: porta `PasswordHasher` (`shared/application/ports.ts`); em produção `ScryptPasswordHasher` (`node:crypto`, sal de 16 bytes, N=16384 r=8 p=1, 64 bytes, `scrypt$N$r$p$<sal b64>$<hash b64>`, `timingSafeEqual`, confere com os parâmetros gravados no hash). Nos testes, `PredictablePasswordHasher` (`"senha(abc)"`, instantâneo); o e2e usa o scrypt de verdade.
- **A senha só muda por `savePassword` / `savePasswordReset`**. O `save()` de uma linha existente NÃO grava `senhaHash` nem `versaoSessao` (só no insert): um descadastro ou link novo gravado a partir de uma entidade lida antes nunca desfaz uma troca de senha feita no meio — nem devolve a validade às sessões que ela derrubou.
- **Senha nova encerra as sessões de antes**: `Subscriber.versaoSessao` (coluna `versao_sessao`, default 0) sobe a cada `definirSenha` (redefinir, trocar, primeira senha da conta antiga) e vai no JWT como `ver`. `requireAuth`/`optionalAuth` perguntam ao `SessionAccounts.sessionVersion(id)` (uma busca por chave primária): conta excluída (`null`) ou versão diferente → 401. Token sem `ver` (emitido antes da regra) conta como 0. Fecha o caso "alguém criou a conta com o meu e-mail e ficou com a sessão de 30 dias": a dona usa o Esqueci a senha e a sessão da intrusa cai. O cadastro nasce na versão 0 (não passa por `definirSenha`).
- **Nunca sai**: presenter, sessão, exportação LGPD (`GET /me/exportar`) e log não levam hash nem senha — só `temSenha` no `/me`. O e2e e o contrato da privacidade conferem.
- **Links por e-mail** (`application/links-por-email.ts`, `EmissorDeLinks`): UM link pendente por vez na coluna `token` (o token só existe no e-mail). Confirmação e senha nova dividem a coluna (um substitui o outro), mas **cada link só serve pra sua finalidade**: a coluna guarda `chaveDoLink` = `"<finalidade>:<sha256>"` (`confirmacao:` ou `redefinicao:`) e cada rota procura só pela sua — o de confirmação (48 h) não cria senha e o de senha nova não abre sessão sem trocar a senha. Como a finalidade está no próprio valor, o compare-and-set do consumo já confere as duas coisas. O de senha nova também confirma o e-mail. Uso único; expira. O limite de 60 s por endereço deduz a emissão pela validade, testando as duas.
- **Tokens vão no fragmento da URL, nunca na query**: `${APP_URL}/entrar#token=…`, `${APP_URL}/redefinir-senha#token=…`, `${APP_URL}/descadastrar#token=…`. O fragmento não chega em servidor, log, `Referer` nem script de anúncio/analytics.
- **Limite por IP** (`LIMITES_POR_IP` em `identidade.routes.ts`), um contador por rota, a cada 15 min: cadastrar 10, entrar 10, esqueci-senha 5, reenviar-confirmacao 5, redefinir-senha 20, verificar 20, `/me/senha` 10 (depois do `requireAuth`), descadastrar 20.
- **Tarefas em segundo plano** (`BackgroundJobs`, `shared/infra/background-jobs.ts`): no próprio processo, sem fila nem retentativa; o trabalho começa num `setImmediate` (depois de a resposta sair), falha vai pro log. `container.close()` espera as pendentes antes de fechar o banco; os testes chamam `idle()` antes de olhar o e-mail (o e2e faz isso a cada chamada).

## Produto (não negociável)

- Conta com e-mail e senha (ver "Autenticação" acima). A senha só existe como hash scrypt; o token dos links só existe no e-mail e o banco guarda o SHA-256. Link é de uso único (compare-and-set) e expira.
- Respostas que não revelam quem tem conta: esqueci-senha e reenviar-confirmacao são sempre 202 com a mesma frase; entrar dá o mesmo 401 (e o mesmo tempo) pra e-mail sem conta, senha errada e conta sem senha (o 403 de conta pendente só sai com a senha certa). O cadastro é a exceção aceita pelo produto (409 "Já existe uma conta com esse e-mail…" pra conta confirmada).
- A conta só vale com o e-mail confirmado: o cadastro não abre sessão; o link abre.
- E-mail mensal só pra quem confirmou o endereço (`emailVerificadoEm`) e está `ativo`. O job reserva o envio com `claimSend` antes de mandar e desfaz com `releaseSendClaim` se falhar: execuções sobrepostas não duplicam e-mail.
- LGPD: exportar e excluir tudo (módulo `privacidade`). Exclusão é física, não flag, numa transação, apagando na ordem das FKs: gastos fixos → dívidas → perfil → categorias personalizadas → planos, metas, check-ins → grupos (itens antes) → investimentos (com operações e cotações) → alerta de ações → subscriber.
- Nunca recomendar produto, banco, corretora ou emissor em nenhum texto.
- Dinheiro sem centavo quebrado: no máximo 2 casas.

## Banco

- Migrations em `prisma/migrations`, SQL escrito/revisado à mão quando há rename (Prisma gera DROP+ADD).
- Migration nova no código = `yarn prisma:deploy` (`prisma migrate deploy`) no banco ANTES de usar a API: o Prisma lê todas as colunas do model, então coluna faltando (ex.: `senha_hash`, de `20260924000000_senha`, e `versao_sessao`, de `20260924010000_versao_da_sessao`) derruba com 500 toda rota que lê a conta, inclusive o middleware de sessão. Idem `meta_guardados` (`20260925000000_meta_guardados`) pra toda rota que lê o perfil (perfil, planos, exportar), e as tabelas de `20261126000000_investimentos` pra `/investimentos`, `GET /me/exportar` e `DELETE /me`, e `indices_economicos` (`20261126010000_indices_economicos`) pra `GET /indices`, e a coluna `rende_em` (`20261127000000_rende_em`) pra tudo que lê investimentos, e `alertas_acoes` + `bolsa_*` (`20261210000000_alerta_de_acoes`) pra `/alertas/acoes`, `/tarefas/alertas-de-acoes`, `GET /me/exportar` e `DELETE /me`. `/api/health/ready` continua ok nesse caso.
- O catálogo de categorias é semeado na migration e reaplicável com `yarn db:seed` (lê do motor).
- `.env` do usuário tem a senha do Postgres local como placeholder: não tente adivinhar. Sem banco, use `PERSISTENCIA=memoria`.
