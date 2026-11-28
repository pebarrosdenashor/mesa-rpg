# Mesa — mesa virtual de RPG

Mesa virtual feita sob medida para jogar com os amigos: mapa com grid, tokens, régua, dados, chat e fichas no modelo Ordem Paranormal. Roda direto no navegador, hospedada de graça no GitHub Pages, com o Supabase (gratuito) sincronizando tudo em tempo real.

## O que já faz

- **Mesas com código**: o mestre cria a mesa e manda o link de convite. O "link de mestre" (🔑) abre a mesa como mestre em outro aparelho.
- **Cenas** (🎬, mestre): cada cena tem seus mapas, tokens, desenhos e névoa. Crie, renomeie, duplique, reordene e apague. Ao abrir uma cena, ela abre para todos.
- **Mapa** (🗺, mestre): a imagem entra na cena como um item da camada de mapa. Clique nela para selecionar; arraste os cantos para redimensionar (Shift solta a proporção), digite quantos quadrados ela ocupa, encaixe no grid, trave, esconda dos jogadores ou apague (Delete). Arrastar o mapa sem selecionar só navega.
- **Grid** (⚙): tamanho do quadrado, cor, opacidade e quanto vale cada quadrado (1,5 m por padrão).
- **Tokens**: arrastar com encaixe no grid (todos veem ao vivo), cor, imagem, tamanho 1×1 a 4×4, escondidos dos jogadores, ordem.
- **Desenho** (✏️, todos; tecla D): lápis, linha (Shift: 45°), retângulo, círculo com o raio em metros (áreas de efeito), texto e borracha; cor, espessura e preenchimento. Cada um apaga os próprios desenhos; o mestre apaga qualquer um.
- **Névoa de guerra** (🌫, mestre; tecla F): esconder ou revelar com retângulo ou polígono, "Cobrir tudo", desfazer e limpar. Os jogadores veem preto; o mestre vê translúcido.
- **Régua** (tecla R) visível para todos, **ping** com Shift+clique.
- **Dados e chat**: `1d20+5`, `3d20kh1`, `2d20kl1`, `2d6+1d4-1`; `/r 1d20+3 Luta` ou `/gr 1d20` para rolagem secreta (só você e o mestre veem).
- **Fichas**: pela extensão de Ordem Paranormal (abaixo).

## Extensões do Owlbear Rodeo

A Mesa roda extensões feitas para o Owlbear Rodeo **sem precisar mudar nada nelas**: ela fala o mesmo "idioma" do SDK do Owlbear (`@owlbear-rodeo/sdk`). Já vêm na mesa:

| Extensão | Jogadores veem o botão? |
|---|---|
| Fichas de Ordem Paranormal (`fichas-ordem-paranormal`) | sim |
| Hexatombe (`hexatombe`) | sim |
| Escudo do Mestre — Hexatombe (`mestre-hexatombe`) | não |
| Roteiro do Hexatombe (`roteiro-hexatombe`) | não |
| Mapa do Hexatombe (`hexatombe/mapa`) | sim |
| Battlemaps do Hexatombe (`hexatombe/battlemaps`) | não |
| Cutscenes do Hexatombe (`hexatombe/cutscene`) — abrem na tela de todos quando o mestre toca | não |

Os ícones ficam na coluna à esquerda do mapa; cada um abre a extensão numa janela que dá para arrastar. O mestre vê um 🔒 nos botões que os jogadores não veem.

**🧩 Extensões** (só o mestre), na barra de cima:
- **Na mesa** — liga ou desliga a extensão para todo mundo.
- **Jogadores** — se os jogadores veem o botão dela. O que a extensão faz em segundo plano (sons e sussurros do Escudo, barras de PV/PD no token, sino do Hexatombe, efeitos de crítico) continua funcionando para todos enquanto ela estiver na mesa.
- ↑ muda a ordem; dá para colar o link do `manifest.json` de qualquer outra extensão do Owlbear.

Clique com o botão direito num token para ver as opções das extensões (ex.: "Vincular à ficha aberta").

O que a ponte cobre: jogador e grupo, metadados da sala e da cena, mensagens entre jogadores (broadcast), itens da cena e itens locais (formas, textos, rótulos, imagens, anexos que seguem o token), menus de clique direito, janelas modais e popovers, ação da extensão, avisos, viewport e grid. Ferramentas de desenho personalizadas (`OBR.tool`), névoa e upload de cenas do Owlbear ainda não são suportadas.

## Colocar online (uma vez só, ~10 minutos)

### 1. Supabase (o "servidor")
1. Crie uma conta em <https://supabase.com> e clique em **New project** (plano gratuito).
2. No menu lateral, abra **SQL Editor**, cole todo o conteúdo de [`supabase/schema.sql`](supabase/schema.sql) e clique em **Run**.
3. Clique em **Connect** no topo do projeto (ou vá em **Project Settings → API Keys**) e copie a **URL do projeto** e a chave **publishable** (`sb_publishable_...`).
4. Cole os dois valores em [`js/config.js`](js/config.js):
   ```js
   export const SUPABASE_URL = "https://xxxx.supabase.co";
   export const SUPABASE_ANON_KEY = "sb_publishable_...";
   ```
   (A chave *publishable* — ou a antiga *anon* — é feita para ficar no site; nunca use a *secret* nem a *service_role*.)

### 2. GitHub Pages (o site)
1. Suba esta pasta para um repositório no GitHub.
2. No repositório: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, pasta `/ (root)`.
3. Em um ou dois minutos o site fica em `https://SEU-USUARIO.github.io/NOME-DO-REPO/`.

> Sem o passo 1, o app funciona em **modo local**: dá para testar abrindo duas abas no mesmo navegador, mas os amigos não conseguem entrar.

### Jogar sem servidor (modo local)

Se o Supabase estiver fora do ar (no plano gratuito ele pausa projetos parados por uma semana), marque **"Jogar sem servidor (modo local)"** no lobby, ou clique em **"Entrar sem servidor"** quando aparecer o erro de conexão. Também dá para abrir o site com `?local` no fim do link. No modo local tudo fica salvo só no seu navegador e os amigos não conseguem entrar; as mesas criadas online continuam no servidor e voltam quando ele voltar.


## Como usar

- **Mestre**: digite seu nome → *Criar mesa* → *Convidar* (copia o link) → mande para os jogadores. Use *Mapa* para subir a imagem e *Cena* para ajustar o grid.
- **Jogador**: abre o link, digita o nome, *Entrar*. Na aba *Fichas*, *Nova ficha*; dentro da ficha, *Criar token no mapa*.
- Rodinha do mouse dá zoom; arrastar o fundo move a câmera; duplo clique num token abre a ficha ligada; Delete apaga o token selecionado (mestre).

## Limites a saber

- Não há login: quem tem o código da mesa entra. As restrições (ficha escondida, rolagem secreta, token oculto) são aplicadas pela interface — alguém que mexa no código pelo navegador conseguiria ver. Para uma mesa entre amigos é suficiente; se um dia quiser proteção de verdade, dá para acrescentar login do Supabase.
- O plano gratuito do Supabase pausa projetos parados por uma semana; é só entrar no painel e reativar.

## Estrutura

```
index.html          interface
css/style.css       visual
js/config.js        chaves do Supabase
js/net.js           sincronização (Supabase ou modo local)
js/board.js         mapa, grid, tokens, régua, ping
js/sheets.js        fichas
js/chat.js          chat e rolagens
js/dice.js          rolador de dados
js/app.js           lobby e cola entre as partes
js/obr-host.js      ponte compatível com o SDK do Owlbear Rodeo
js/dock.js          doca, janelas, modais e popovers das extensões
supabase/schema.sql banco de dados
```

Tudo na mesa é uma "entidade" (`scene`, `token`, `sheet`, `msg`) guardada numa única tabela, então acrescentar coisas novas (iniciativa, névoa de guerra, desenhos, outros sistemas de ficha) é criar um novo tipo de entidade.

## Publicar uma atualização

Antes de enviar mudanças para o GitHub, rode `sh tools/versao.sh`. Ele carimba uma versão nova nos links dos arquivos `.js` e `.css`, para o navegador dos jogadores não continuar usando arquivos antigos guardados.
