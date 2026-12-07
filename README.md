# Equipa Soares — site com chat

Landing page em que o chat está no centro da experiência. O visitante escreve o que procura, o bot (Closebot) responde, e o site mostra os imóveis da carteira em cartões. Quando o visitante deixa o contacto, o lead vai para o GHL.

## Peças
| Peça | Onde | O que faz |
|---|---|---|
| Site | Vercel (este repositório) | Página inicial e ecrã do chat |
| Base de dados e funções | Supabase, projeto `jzcicdwyofmjorzqpgbs` | Guarda as conversas, fala com o Closebot e com o GHL |
| Bot | Closebot, bot "Equipa Soares – Web" | Conversa e qualifica |
| CRM | GHL **"Inventivebox | Live"** (`MNMLBHemAaI166c6LJGb`, antiga Sandbox) | Imóveis (objeto Imóveis) e leads |

**Conta GHL (07/12/2026):** a conta `MNMLBHemAaI166c6LJGb`, antes "Inventivebox | SANDBOX", passou a chamar-se "Inventivebox | Live" e é a conta em produção. O ID não mudou.

**Proteção:** as funções só escrevem na conta `MNMLBHemAaI166c6LJGb` (no código chama-se `SANDBOX_LOCATION`, nome antigo), a menos que se defina `ALLOW_GHL_PRODUCTION=true`. Como essa conta já é a de produção, não é preciso mudar nada; a proteção só trava escritas noutra conta GHL.

## Funções do Supabase (`supabase/functions`)
- `chat`: inicia a conversa, envia a mensagem ao Closebot e devolve as mensagens novas.
- `closebot-reply`: recebe a resposta do Closebot (protegida pelo `CLOSEBOT_REPLY_SECRET`).
- `closebot-contact`: (opcional) dá ao Closebot os dados conhecidos do visitante.
- `imoveis`: lê os imóveis do GHL e devolve só os campos públicos. Nunca devolve a morada.
- `lead`: guarda o lead e cria ou atualiza o contacto no GHL, com uma nota de qualificação.

## Configurar o Closebot e os segredos
Ver [docs/closebot.md](docs/closebot.md).

## Trabalhar no site
```
npm install
npm run dev
```
O Vercel publica automaticamente cada alteração enviada para o ramo `main`.
