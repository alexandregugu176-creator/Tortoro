# Totoro

Bot de um servidor do Discord: comandos com prefixo `~`, bom dia automático às 6h (Brasília), respostas quando marcam o Totoro e um soundboard. Feito em Node.js (discord.js v14, @discordjs/voice). Sem slash commands.

## Instalar e rodar

Requer Node.js 20 ou superior.

```bash
npm install
cp .env.example .env     # preencha o .env
npm start
```

O ffmpeg e o ffprobe vêm como dependências (`ffmpeg-static`, `ffprobe-static`); não precisa instalar nada no sistema. Se o host já tiver os dois, dá para apontar com `FFMPEG_PATH` e `FFPROBE_PATH`.

### Variáveis do `.env`

| Variável | Obrigatória | Para quê |
|---|---|---|
| `DISCORD_TOKEN` | sim | Token do bot |
| `BOMDIA_CHANNEL_ID` | sim | Canal do bom dia das 6h |
| `REMSOM_ROLE_ID` | recomendada | Cargo que pode usar `~remsom` (sem ela, ninguém remove sons) |
| `GUILD_ID` | não | Se preenchida, o Totoro ignora outros servidores. Também é usada pelo `npm run limpar-slash` |
| `DATA_DIR` | não | Onde ficam sons salvos e estado do bom dia (padrão: `./data`) |

### Developer Portal e permissões

- Message Content Intent **ligada**. Presence e Server Members podem ficar desligadas.
- Convite com escopo `bot` (sem `applications.commands`).
- Permissões: Ver canais, Enviar mensagens, Ler histórico de mensagens, Conectar, Falar.
- O cargo do Totoro precisa enxergar o canal do bom dia e as calls onde for tocar.

## Migração dos slash commands antigos

Uma vez só, com `DISCORD_TOKEN` (e `GUILD_ID`, para limpar também os do servidor) no `.env`:

```bash
npm run limpar-slash
```

O índice de sons da instalação antiga estava vazio; se houver sons fora do ZIP, adicione de novo com `~addsom`.

## Comandos

`~help`, `~bomdia`, `~kenny`, `~musica`, `~ff`, `~letra`, `~escolhe a, b, c`, `~elogiar @pessoa`, `~xingar @pessoa`, `~implicar @pessoa [mensagem]`, `~addsom <nome> [link]`, `~remsom <nome>`, `~sons`, `~sair` e `~<nome do som>`. Comandos não diferenciam maiúsculas de minúsculas.

Limites (em memória, zeram ao reiniciar): `~xingar` 1/min por pessoa e 1/3 min por alvo; `~implicar` 1/min por remetente e 1/5 min por destinatário, até 300 caracteres.

### Soundboard

- Até 20 sons, 30 segundos e 10 MB por arquivo. Áudio ou vídeo (só o áudio é guardado).
- Nome: minúsculas, letras, números e hífens; nome repetido ou igual a um comando é recusado.
- `~addsom` aceita link direto, anexo na mensagem ou resposta a uma mensagem com anexo (nessa ordem de prioridade).
- Links só http/https nas portas 80/443; endereços internos (localhost, redes privadas, metadados de nuvem) são bloqueados, inclusive após redirecionamentos.
- Sem fila: se algo já está tocando, o novo pedido é recusado.
- 2 minutos sem tocar: sai da call e avisa no canal do último pedido reproduzido. `~sair` só funciona para quem está na call com o Totoro.

## Editar os bancos

Os textos ficam na pasta `bancos/`, em arquivos `.txt` editáveis à mão: linha em branco separa entradas, linhas seguidas são a mesma mensagem, cabeçalhos de seção (`Perguntas:`, `Elogios:`...) não entram no sorteio. Ao salvar, o Totoro recarrega só o arquivo alterado, sem reiniciar. Se a edição for inválida (ex.: modelo sem `@usuario`, `bomdia` com menos de 2 mensagens distintas), ele registra o erro no log e continua com a última versão válida.

`bancos/gatilhos_amor.txt` é a lista de expressões de carinho que fazem o Totoro responder com a seção "Relacionado a amor". Uma por linha; acentos, maiúsculas e letras repetidas são ignorados.

## Bom dia automático

Às 6h de Brasília (fuso fixo, não depende do servidor). O estado fica em `data/estado.json`: a mensagem nunca repete a do dia anterior, mesmo após reiniciar. Se o bot estiver offline às 6h, ao voltar ele envia só o bom dia do dia atual. Observação: no primeiro deploy, se já passou das 6h, ele envia um bom dia na hora (não há estado anterior).

## Hospedagem (Shardcloud)

Confira no painel/documentação do host antes de subir, porque isto não foi verificado:

1. O disco é persistente entre deploys? Se não for, os sons salvos e o estado do bom dia se perdem. Use `DATA_DIR` apontando para o volume persistente, se houver um.
2. Dá para editar os `.txt` em `bancos/` com o bot online (painel de arquivos/SFTP)? Se só der para reenviar o projeto, a recarga automática não terá utilidade.
3. Node 20+ e memória (recomendo 256–512 MB por causa da voz).
4. Qual arquivo de configuração o host exige (arquivo principal: `src/index.js`).

## Testes

```bash
npm test
```

Cobrem bancos reais, regras de menção, comandos e limites, bom dia (6h, reinício, recuperação), validação de áudio com ffmpeg, proteção contra links internos e a lógica de voz (sem fila, saída por inatividade). Não substituem o teste no servidor real: veja o checklist abaixo.

## Checklist no servidor real

- Comandos e permissões (`~remsom` com e sem o cargo).
- `~implicar` com DM fechada e os limites por pessoa/alvo.
- Editar um banco válido e um inválido com o bot online.
- As quatro respostas de menção (só menção, amor, pergunta, afirmação).
- Bom dia das 6h e recuperação após reiniciar.
- `~addsom` pelos três caminhos; arquivo longo, grande e sem áudio.
- Tocar um som, pedir outro durante a reprodução (deve recusar) e esperar a saída por inatividade.
