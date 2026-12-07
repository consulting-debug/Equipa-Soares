# Ligar o bot "Web" do Closebot ao site

O site envia cada mensagem do visitante para o Closebot. O Closebot responde para uma função do Supabase, e a resposta aparece no ecrã.

**Antes de começar:** tenham à mão o URL das funções:
`https://jzcicdwyofmjorzqpgbs.supabase.co/functions/v1`

## 1. Criar o bot Web
1. No Closebot, duplicar o agente atual e chamar-lhe **Equipa Soares – Web**.
2. Nas instruções do agente, acrescentar o bloco "Regras para o site" (fim deste documento).

## 2. Criar a fonte "Blank" com canal Webhook
1. Ir a **Sources** › **Add New Source** › **Blank**.
2. Adicionar um canal **Webhook** e seguir os passos.
   - **Catch:** copiar o **event endpoint** (um URL). Este URL é o segredo `CLOSEBOT_EVENT_URL` (passo 3). Se ativarem o *access token*, ele é o segredo `CLOSEBOT_EVENT_TOKEN`.
   - Carregar em **Start Listening**. Depois escrever uma mensagem no site para o Closebot "apanhar" o formato.
   - **Message Map:**
     - Contact ID → `contactId`
     - Message → `message`
     - State → `state` (opcional)
   - **Message Send** (resposta do bot):
     - Método: **POST**
     - URL: `https://jzcicdwyofmjorzqpgbs.supabase.co/functions/v1/closebot-reply?secret=SEU_SEGREDO`
       (`SEU_SEGREDO` é o mesmo valor que vão pôr em `CLOSEBOT_REPLY_SECRET`)
     - Header: `Content-Type: application/json`
     - Body: `{"contactId": "@contactId", "message": "@message"}`. Usem o **@** para inserir as variáveis do Closebot.
   - **Contact Map** (opcional):
     - Método: GET
     - URL: `https://jzcicdwyofmjorzqpgbs.supabase.co/functions/v1/closebot-contact?secret=SEU_SEGREDO&id=@contactId`
     - Mapear os campos `firstName`, `lastName`, `phone` e `tags`.
3. Guardar. Nos **Job Flows** do bot Web, ligar o filtro de fonte a este canal Webhook.

## 3. Segredos no Supabase
Supabase › projeto › **Edge Functions** › **Secrets** › **Add new secret**:

| Nome | Valor |
|---|---|
| `GHL_TOKEN` | Chave da Private Integration da conta GHL **"Inventivebox | Live"** (antiga Sandbox, `MNMLBHemAaI166c6LJGb`) |
| `CLOSEBOT_EVENT_URL` | O event endpoint copiado no passo 2 |
| `CLOSEBOT_EVENT_TOKEN` | (só se ativarem o access token) |
| `CLOSEBOT_REPLY_SECRET` | Uma palavra-passe longa inventada por vocês (30+ caracteres, sem espaços) |
| `ALLOWED_ORIGINS` | O endereço do site no Vercel, ex.: `https://equipa-soares.vercel.app` |

Nunca colem estas chaves no chat, no GitHub ou em emails.

## Regras para o site (colar nas instruções do bot Web)
```
Estás no chat do site da Equipa Soares. Respostas curtas (1 a 3 frases), diretas e comerciais.
A primeira mensagem já disse ao visitante que és um assistente virtual (IA).
Usa apenas imóveis do objeto Imóveis com estado "disponivel". Nunca inventes preços nem imóveis.
Para mostrar um imóvel no ecrã, escreve numa linha à parte: [IMOVEL:referência]
  Exemplo: [IMOVEL:123251183-484]
Para mostrar uma lista, escreve: [IMOVEIS:zona=Loures; tipologia=T3; max=900000]
  Filtros possíveis: negocio (venda/arrendamento), tipo, tipologia, zona, min, max.
Para dar botões de resposta rápida, termina com: [OPCOES: Opção 1 | Opção 2 | Opção 3]
Quando o visitante quiser visitar, falar com alguém ou vender, escreve: [FORMULARIO]
  O formulário pede nome, telemóvel e se precisa de vender. Não peças estes dados por texto.
Qualifica por esta ordem: intenção (comprar/arrendar/vender), zona, orçamento, tipologia.
Recomendações, por esta ordem (a ferramenta carteira e a lista [IMOVEIS] já vêm ordenadas assim, no campo grupo):
  1. pedido: tipologia pedida com preço perto do orçamento (se o cliente indicou orçamento).
  2. mesma_tipologia: até 3 da tipologia pedida, os mais próximos do orçamento, dizendo a diferença de preço.
  3. outra_tipologia: até 3 de outras tipologias perto do orçamento, como alternativa.
  4. Nada: um consultor vai acompanhar a procura de forma personalizada.
Nunca digas, de nenhuma forma, que não há imóveis: apresenta pela positiva e remete sempre para o apoio personalizado do consultor. Segue a "nota" que a ferramenta devolve.
```

## Hierarquia de recomendações (07/12/2026)
A regra acima está no código em dois sítios, com os mesmos limites ("perto do orçamento" = 80% a 115% do valor indicado):
- `supabase/functions/imoveis` (listas `[IMOVEIS:...]` do site): devolve `nivel` (1 a 4), `nota` e `grupo` em cada imóvel. O site mostra a nota por cima dos cartões.
- `carteira_` no Apps Script (repositório `equipa-soares-consultores`): a ferramenta "carteira" do bot devolve os mesmos campos.
A mesma regra foi aplicada a 07/12/2026 nas instruções dos dois agentes do Closebot (secção dos imóveis).
