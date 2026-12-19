# Cesta Barata: envio de ofertas

Recebe prints de encartes, posts e stories pelo **bot do Telegram** ou pela **tela web em Angular**,
lê produtos, preços e validade com IA e guarda tudo no banco para comparar depois.

```
Telegram (foto, arquivo ou link) ──┐
                                   ├─► API NestJS ─► fila (BullMQ + Redis) ─► worker ─► Claude (visão)
Angular (arrastar, Ctrl+V ou link) ┘        │                                   │
                                            └── PostgreSQL ◄────────────────────┘
                                                                                 └─► resposta no Telegram
```

## Como o fluxo funciona

1. **Entrada.** O bot e a API web chamam o mesmo `IngestaoService`, então as regras são iguais:
   - aceita JPG, PNG, WEBP e GIF; corrige rotação e reduz para no máximo 2000 px;
   - a mesma imagem enviada de novo em até 7 dias não é lida outra vez (economiza IA);
   - links: se for imagem, baixa direto; se for página, usa a imagem de pré-visualização (`og:image`).
2. **Supermercado.**
   - Telegram: se a legenda tiver o nome (ou um apelido) do mercado, já segue. Senão, o bot pergunta com botões,
     incluindo “Descobrir pela imagem”.
   - Web: a pessoa escolhe na lista, ou deixa “Descobrir pela imagem”.
3. **Fila.** O envio entra no BullMQ, com 3 tentativas em caso de falha.
4. **Leitura.** O worker manda a imagem para o Claude com uma ferramenta de resposta estruturada
   (`registrar_ofertas`), valida o resultado e calcula o preço por kg/L para comparar embalagens.
5. **Revisão.** Itens com confiança abaixo de 0,7, ou sem supermercado identificado, ficam marcados com `revisar = true`.
6. **Retorno.** O Telegram recebe um resumo; a tela web consulta o status a cada 2,5 s e mostra as ofertas como etiquetas.
7. **Mesmo preço = mesma oferta.** Se o supermercado já tem a oferta com o mesmo produto, marca, embalagem, condição
   e preço, ela não é cadastrada de novo: só a **data de publicação** (`publicadaEm`) é atualizada, e a validade, se a
   nova for maior. Preço diferente vira uma oferta nova, e o histórico de preços fica guardado. Vale para os três
   canais (web, Telegram e Instagram), inclusive quando a mesma imagem é repostada.
8. **Instagram (automático).** Toda noite o backend visita os perfis escolhidos e manda cada imagem nova para a
   mesma fila de leitura. Veja "Coleta automática do Instagram".

## Como rodar localmente

Pré-requisitos: Node 20+ e Docker Desktop (com WSL 2) aberto.

### 1. Banco (Postgres) e fila (Redis)

Na pasta `cesta-barata/` (onde fica o `docker-compose.yml`):

```bash
docker compose up -d --wait     # sobe cesta-postgres (5432) e cesta-redis (6379)
docker compose ps               # os dois devem aparecer como "healthy"
```

Os dados ficam nos volumes `pgdata` e `redisdata` e continuam lá quando os containers são parados.

| Ação                          | Comando                    |
|-------------------------------|----------------------------|
| Parar                         | `docker compose stop`      |
| Remover containers            | `docker compose down`      |
| Apagar tudo, inclusive dados  | `docker compose down -v`   |
| Ver logs do Postgres          | `docker compose logs -f postgres` |

> Se houver um Postgres instalado no Windows usando a porta 5432, pare esse serviço ou troque a porta
> do container para `"5433:5432"` e ajuste a porta no `DATABASE_URL` do `backend/.env`.

### 2. Backend

```bash
cd backend
cp .env.example .env            # só na primeira vez; preencha GEMINI_API_KEY ou ANTHROPIC_API_KEY (veja "Chave da IA")
npm install                     # também roda o "prisma generate"
npx prisma migrate dev          # cria/atualiza as tabelas
npm run start:dev               # API em http://localhost:3000/api
```

Para testar: abra http://localhost:3000/api/supermercados. Deve responder `[]` (ou a lista de mercados).

Sem `TELEGRAM_BOT_TOKEN` o backend sobe normalmente, só com o bot desligado.

### 3. Frontend

Em outro terminal:

```bash
cd frontend
npm install
npm start                       # http://localhost:4200, com /api encaminhado para o backend
```

### 4. Conectar no Postgres pelo DBeaver

1. **Banco de dados → Nova conexão → PostgreSQL**.
2. Preencha:

   | Campo    | Valor       |
   |----------|-------------|
   | Host     | `localhost` |
   | Porta    | `5432`      |
   | Banco    | `cesta`     |
   | Usuário  | `cesta`     |
   | Senha    | `cesta`     |

3. Se o DBeaver pedir, deixe ele baixar o driver. Clique em **Testar conexão** e depois em **Concluir**.
4. As tabelas ficam em `cesta → Schemas → public → Tables`. Os nomes têm letra maiúscula, então no SQL use
   aspas: `SELECT * FROM "Supermercado";`.

O container precisa estar rodando (`docker compose up -d`) para a conexão funcionar.

## Backend (NestJS): montando do zero

Esta seção só é necessária para recriar o projeto a partir do `nest new`. Para rodar o projeto como está, use
[Como rodar localmente](#como-rodar-localmente).

Pré-requisitos: Node 20+, Docker.

```bash
docker compose up -d                         # Postgres + Redis

npx @nestjs/cli new backend --package-manager npm
cd backend
rm src/app.controller.ts src/app.controller.spec.ts src/app.service.ts

npm i @nestjs/bullmq bullmq @anthropic-ai/sdk telegraf sharp dotenv @prisma/client@6
npm i -D prisma@6 @types/multer
```

Copie as pastas `src/` e `prisma/` deste projeto por cima das do projeto gerado, e o `.env.example` como `.env`.

No `tsconfig.json`, confira se existe `"esModuleInterop": true` (usado pelos imports do `sharp` e do SDK da Anthropic).

> O código usa a API clássica do Prisma (`PrismaClient` + `prisma generate`), por isso a versão está fixada na 6.

```bash
npx prisma migrate dev --name inicio
npm run start:dev
```

### Cadastrar os supermercados

Pelo `npx prisma studio` ou direto no banco. Os apelidos ajudam a reconhecer o mercado pela legenda
ou pelo nome do perfil que aparece no story:

```sql
INSERT INTO "Supermercado" (id, nome, apelidos) VALUES
  ('mercado-a', 'Mercado A', ARRAY['mercadoa', '@mercadoa.oficial']),
  ('mercado-b', 'Mercado B', ARRAY['mercado b', '@mercadob']);
```

### Criar o bot do Telegram

1. No Telegram, fale com o **@BotFather**, envie `/newbot` e siga as instruções.
2. Coloque o token em `TELEGRAM_BOT_TOKEN` no `.env`.
3. Reinicie o backend, abra o seu bot e envie `/id`. Ele responde com o ID do chat.
4. Coloque esse ID em `TELEGRAM_CHATS_PERMITIDOS` para que só você (ou sua equipe) consiga usar o bot e gastar créditos da IA.

### Coleta automática do Instagram

O backend usa a **API oficial da Meta** (Business Discovery), e não um robô que faz login no Instagram.
Robôs que fazem login e navegam pelo app violam os termos do Instagram e costumam ter a conta bloqueada em poucos
dias. Pela API, a conta não corre esse risco.

O que a API entrega: os posts do **feed** (imagens e todas as fotos de um carrossel) de perfis **Profissionais**
(Empresa ou Criador). Quase todo supermercado é perfil comercial. **Stories e reels não entram**; para eles continue
usando o print no Telegram ou na web.

**Uma vez só: criar a conta e o token**

1. Crie uma conta no Instagram para o projeto e mude para **Conta profissional → Empresa**
   (Configurações → Tipo de conta e ferramentas).
2. Crie uma **Página no Facebook** e conecte a conta do Instagram a ela
   (na Página: Configurações → Contas vinculadas → Instagram).
3. Em https://developers.facebook.com crie um **App** do tipo *Empresa* e adicione o produto
   **Instagram Graph API** (a "API do Instagram com login do Facebook"). O app pode ficar em modo de
   desenvolvimento: só você vai usá-lo.
4. No **Graph API Explorer** (Ferramentas → Graph API Explorer), escolha o app e gere um token de usuário com as
   permissões `instagram_basic`, `pages_show_list`, `pages_read_engagement` e `business_management`.
5. Descubra o id da sua conta do Instagram no próprio Explorer:
   `GET me/accounts?fields=instagram_business_account{id,username}`. O número em `instagram_business_account.id`
   vai em `INSTAGRAM_USER_ID`.
6. Token que não expira: no **Gerenciador de Negócios** → Usuários do sistema, crie um usuário do sistema, dê acesso
   ao app e à Página e gere o token com as mesmas permissões. Coloque em `INSTAGRAM_TOKEN`.
   (Um token comum do Explorer dura 1 hora; o "de longa duração" dura 60 dias. Quando expirar, a tela Instagram
   mostra o erro.)
7. Reinicie o backend. O log mostra `Coleta do Instagram agendada: "0 22 * * *"`.

Teste rápido do token (troque os valores):

```bash
curl "https://graph.facebook.com/v23.0/SEU_INSTAGRAM_USER_ID?fields=business_discovery.username(atacadao){media.limit(1){media_url,timestamp}}&access_token=SEU_TOKEN"
```

**Escolher os perfis:** na tela **Instagram** do app, informe o @ de cada supermercado (ou cadastre um novo já com o @).

**Como a coleta funciona**

- Roda todo dia às 22h (`INSTAGRAM_HORARIO`, formato cron, no fuso `INSTAGRAM_FUSO`). O agendamento fica no Redis,
  então sobrevive a reinícios. O botão **Coletar agora** roda na hora.
- Para cada perfil, pega só os posts publicados depois da última coleta (na primeira vez, os últimos
  `INSTAGRAM_DIAS_INICIAIS` dias) e baixa cada imagem. O mesmo post nunca é coletado duas vezes.
- Cada imagem entra na mesma fila dos envios manuais, já com o supermercado definido e com a data do post como
  "hoje" para a IA interpretar validades do tipo "só até domingo".
- Se der erro no meio (token, limite da API), a coleta para naquele perfil e a próxima continua de onde parou.
  O erro aparece na tela Instagram.

### Chave da IA

Crie uma chave em https://console.anthropic.com e coloque em `ANTHROPIC_API_KEY`.
`CLAUDE_MODEL` vem como `claude-sonnet-5-5`; para baratear, teste `claude-haiku-5-5` e compare a precisão com alguns encartes reais.

A API da Anthropic é paga por uso, com créditos comprados no Console.

### Escolhendo quem lê as imagens

`IA_PROVEDOR` no `.env` aceita `anthropic`, `gemini` ou `simulado`. Vazio, o backend usa a primeira chave preenchida
(`ANTHROPIC_API_KEY`, depois `GEMINI_API_KEY`) e, sem nenhuma, o modo simulado. O log mostra na inicialização qual
provedor e qual modelo estão em uso. Depois de mudar o `.env`, reinicie o backend.

**Gemini (plano gratuito do Google):**
1. Entre em https://aistudio.google.com/apikey com uma conta Google e clique em **Create API key**.
2. Cole a chave em `GEMINI_API_KEY` no `backend/.env` e reinicie o backend.
3. `GEMINI_MODEL` é uma lista separada por vírgula, que vem como `gemini-3.5-flash,gemini-3.5-flash-lite`. Se um modelo
   responder que está sobrecarregado (503), que o limite estourou (429) ou demorar demais, o backend tenta o próximo da
   lista. Para ver os modelos disponíveis para a sua chave:
   `https://generativelanguage.googleapis.com/v1beta/models?key=SUA_CHAVE`.

No plano gratuito a leitura de um encarte costuma levar de 40 s a 1 min, e às vezes o Google responde que o modelo
está com alta demanda. A tela continua consultando sozinha até terminar. O plano gratuito também tem limite de
requisições por minuto e por dia; os números aparecem no AI Studio. Se todos os modelos da lista falharem, a fila
tenta de novo depois de 10 s e 20 s. No plano gratuito, o Google pode usar o conteúdo enviado para melhorar os
produtos dele, então use só imagens públicas, como encartes e posts.

**Modo simulado:** o backend não chama nenhuma IA e devolve sempre as mesmas 4 ofertas de exemplo, com `[SIMULADO]` no
nome. Upload, fila, banco, tela e bot funcionam normalmente; só a leitura da imagem é falsa. Uma das ofertas vem com
confiança 0,6, para mostrar o fluxo de revisão.

## Frontend (Angular 17+): montando do zero

```bash
npx @angular/cli new frontend --style=scss --routing=false
cd frontend
```

1. Copie `src/app/envio/` e `src/app/app.config.ts` deste projeto, e o `proxy.conf.json` para a raiz.
2. Em `src/app/app.component.ts`, importe `EnvioComponent` e use `<app-envio />` no template.
3. No `<head>` do `src/index.html`, adicione as fontes:
   ```html
   <link rel="preconnect" href="https://fonts.googleapis.com">
   <link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;500;600&display=swap" rel="stylesheet">
   ```
4. Rode com o proxy, para que `/api` vá para o NestJS:
   ```bash
   npx ng serve --proxy-config proxy.conf.json
   ```

Na tela dá para arrastar vários prints de uma vez, escolher arquivos, colar com Ctrl+V ou enviar um link.

## Rotas da API

| Método | Rota                  | Uso                                                       |
|--------|-----------------------|-----------------------------------------------------------|
| GET    | `/api/supermercados`  | Lista para o seletor                                      |
| POST   | `/api/supermercados`  | JSON `{ nome, apelidos? }` cadastra um supermercado (409 se já existir) |
| PATCH  | `/api/envios/:id/supermercado` | JSON `{ supermercadoId }` troca o mercado do envio e de todas as ofertas dele |
| GET    | `/api/dashboard`      | Totais, ofertas por supermercado e últimas ofertas        |
| GET    | `/api/ofertas`        | Filtros: `supermercadoId` (id, `todos` ou `sem`), `busca`, `ano`, `mes`, `dia`, `validade` (`todas`, `vigentes`, `vencidas`, `sem_validade`) |
| GET    | `/api/instagram`      | Situação da coleta: configurada?, próximo horário e perfil/última coleta de cada supermercado |
| PATCH  | `/api/supermercados/:id/instagram` | JSON `{ instagram }` define o @ acompanhado (vazio = parar de coletar) |
| POST   | `/api/instagram/coletar` | JSON `{ supermercadoId? }` roda a coleta agora (de um ou de todos) |
| GET    | `/api/comparar`       | `produtos=calabresa,salsicha&base=unidade\|embalagem&vigentes=true`: preço de cada produto em cada mercado e o mais barato para a lista inteira |

## Telas

O menu lateral leva a cinco páginas:

- **Dashboard:** totais, ofertas por supermercado e últimas ofertas lidas.
- **Enviar ofertas:** upload de um ou vários prints (ou uma pasta inteira), com o supermercado de cada envio.
- **Produtos:** escolha um supermercado para ver todos os produtos dele, ou digite só o nome (ex.: calabresa) com
  "Todos os supermercados" para ver esse produto em todos. Filtra por ano, mês e dia em que a oferta foi publicada pela última vez
  e por validade. Na busca por nome, a oferta mais barata por kg/L fica destacada.
- **Comparar preços:** monte uma lista (calabresa, salsicha, picanha…) e veja o preço de cada produto em cada
  supermercado. O mais barato para a lista inteira fica em destaque; se nenhum tiver todos os produtos, a tela mostra
  onde cada um sai mais barato. Compara por kg/L (justo entre embalagens diferentes) ou pelo preço da embalagem.
- **Instagram:** escolha o @ de cada supermercado, veja a próxima coleta, a última de cada perfil (e o erro, se houve)
  e rode a coleta na hora.

As telas usam **PrimeNG 19** (tabelas com paginação, ordenação e busca, cards, selects, tags). O tema é o Aura com o
verde do app, definido em `frontend/src/app/tema.ts`, e segue o modo claro/escuro do sistema. O `chart.js` já está
instalado para gráficos com o `p-chart` do PrimeNG.

### Sinônimos de produtos

A comparação reconhece nomes diferentes do mesmo produto com regras em `backend/src/catalogo/conceito.ts`
(sem IA, sem custo):

- **Espécie separada do nome:** "Picanha", "Picanha bovina" e "Carne bovina picanha" são o mesmo produto;
  "Picanha suína" é outro. Cortes que só existem de boi (picanha, maminha, alcatra, contrafilé…) contam como bovinos
  quando a espécie não está escrita. Cortes que existem em mais de uma espécie (bisteca, costela, peito) só são
  separados quando a espécie aparece.
- **Palavras ignoradas:** carne, bife, tipo, resfriado, congelado, peça, especial…
- **Grafias e junções:** "salcicha" = "salsicha", "contra filé" = "contrafilé", "hot-dog" = "hot dog",
  "c/ osso" = "com osso" (e "com osso" continua diferente de "sem osso").
- **Implícitos:** "Calabresa" é "Linguiça calabresa".

Na lista de comparação, itens que são o mesmo produto viram uma coluna só, e cada oferta é usada para um item só em
cada supermercado. Quando há um produto exato ("Ossobuco"), ele vale mais que um que só contém a palavra
("Peito com ossobuco"). Para ensinar um sinônimo novo, acrescente-o nas listas do topo de `conceito.ts`.

A IA também foi instruída a devolver nomes padronizados (corte + espécie, por extenso, sem marca), então leituras
novas já chegam como "Picanha bovina" em vez de "Carne bovina picanha".

A busca ignora acentos e maiúsculas e exige todas as palavras digitadas: "linguiça calabresa" encontra
"Linguiça tipo calabresa".
| POST   | `/api/envios/upload`  | `multipart/form-data`: `imagem` + `supermercadoId` (ou `auto`) |
| POST   | `/api/envios/link`    | JSON `{ url, supermercadoId }`                            |
| GET    | `/api/envios/:id`     | Status e ofertas lidas                                    |

## Observações

- **Links do Instagram** quase sempre exigem login, então o mais confiável é mandar o print ou
  encaminhar a imagem. Links de encartes em sites de supermercado costumam funcionar bem.
- **Antes de colocar no ar:** troque o disco local por S3/R2 (`ArmazenamentoService`), use webhook no bot
  em vez de long polling, e adicione login na API web, porque hoje qualquer um com o endereço pode enviar imagens.
- **Próximos passos naturais:** uma tela para conferir os itens marcados como `revisar`, o catálogo de produtos
  padronizados (para juntar “Patinho bovino” e “Carne patinho”) e o cálculo da cesta mais barata.
