# Totoro

Bot de um servidor do Discord: comandos com prefixo `~`, bom dia automático às 6h (Brasília), aniversários, boas-vindas/despedida, respostas contextuais quando marcam o Totoro, lembretes persistentes, placar, soundboard com recorte via ffmpeg, som de entrada na call e Dashboard administrativo remoto. Feito em Node.js (`discord.js` v14, `@discordjs/voice`).

## Instalar e rodar

Requer Node.js 20 ou superior.

```bash
npm install
cp .env.example .env     # preencha o .env
npm start
```

O `ffmpeg` e o `ffprobe` vêm como dependências (`ffmpeg-static`, `ffprobe-static`); não precisa instalar nada no sistema. Se o host já tiver os dois, dá para apontar com `FFMPEG_PATH` e `FFPROBE_PATH`.

### Variáveis do `.env`

| Variável | Obrigatória | Para quê |
|---|---|---|
| `DISCORD_TOKEN` | sim | Token do bot |
| `BOMDIA_CHANNEL_ID` | sim | Canal do bom dia das 6h e parabéns |
| `REMSOM_ROLE_ID` | recomendada | Cargo que pode usar `~remsom` e `~remaniversario` |
| `GUILD_ID` | não | Se preenchida, o Totoro ignora outros servidores |
| `DATA_DIR` | não | Onde ficam sons, estado, aniversários, lembretes e placar (padrão: `./data`) |
| `BANCOS_DIR` | não | Pasta persistente para os `.txt` em `bancos/` |
| `BOMDIA_ROLE_ID` / `KENNY_USER_ID` / `TRONCO_USER_ID` / `MAX_SONS` | não | Sobrescrevem IDs especiais e limite padrão de sons (também editáveis pelo Dashboard) |
| `ADMIN_ENABLED` / `CLOUDFLARE_TUNNEL` / `ADMIN_OWNER_ID` / `TOTORO_API_SECRET` | não | Painel administrativo HTTP/WS, túnel Cloudflare e integração com o `totoro-dashboard` |

### Developer Portal e permissões

- **Message Content Intent** e **Server Members Intent** ligadas (boas-vindas e despedida dependem de `GuildMembers`).
- Permissões: Ver canais, Enviar mensagens, Ler histórico de mensagens, Gerenciar mensagens (para apagar comandos), Conectar, Falar.

## Comandos

- **Diversão & Social:** `~help`, `~bomdia`, `~bdtest`, `~kenny`, `~musica`, `~ff`, `~letra`, `~escolhe a, b, c`, `~chance <algo>`, `~ship @pessoa [@pessoa2]`, `~roleta` (ou `~sortearcall`)
- **Interação & Placar:** `~elogiar @pessoa`, `~xingar @pessoa`, `~implicar @pessoa [mensagem]`, `~placar` (ou `~stats`)
- **Aniversários & Lembretes:** `~aniversario @pessoa dd/mm`, `~remaniversario @pessoa`, `~datas`, `~lembrete <tempo> <mensagem>`
- **Soundboard & Voz:** `~addsom <nome> [link] [inicio-fim]`, `~remsom <nome>`, `~sons`, `~sominfo <nome>`, `~<nome>`, `~aleatorio` (ou `~som`), `~meusom <nome|off>`, `~parar`, `~sair`

### Soundboard e recorte

- Até 20 sons por padrão (configurável até 200 no Dashboard/`MAX_SONS`), 30 segundos e 10 MB por arquivo. Áudio ou vídeo (só o áudio é guardado).
- `~addsom` aceita recorte opcional (ex.: `~addsom meme https://.../video.mp4 0:12-0:20` ou `~addsom meme 5-18` com anexo) antes de validar o limite de 30s.
- Links só `http`/`https` nas portas 80/443; endereços internos são bloqueados, inclusive após redirecionamentos.
- `~meusom <nome>` toca seu som tema ao entrar em uma call (com cooldown de 2 min).

## Editar os bancos

Os textos ficam em `bancos/` (com recarga automática ao salvar, sem reiniciar):
- `bomdia.txt`, `estilos_musicais.txt`, `fun_facts.txt`, `musicas.txt`, `elogios.txt`, `xingamentos.txt`, `msozinho.txt`, `modelos.txt`, `p_chaves.txt`, `gatilhos_amor.txt`
- `aniversarios.txt` (mensagens com `@usuario`), `despedida.txt` (com `@usuario`), `ship.txt` (`Baixo:`, `Medio:`, `Alto:`, `Perfeito:`), `contextos.txt` e `gatilhos_extras.txt` (`Saudacoes:`, `Tristeza:`, `Jogos:`)

## Dashboard Administrativo e Shard Cloud

O servidor HTTP/WS interno (`src/admin/server.js`) expõe o status em tempo real, logs, envio de mensagens, CRUD de bancos, soundboard (com recorte e `~meusom`), aniversários, lembretes, boas-vindas/despedida (com botão de teste), placar, gatilhos personalizados e configurações gerais. Pode ser acessado pelo túnel Cloudflare ou pelo projeto separado `totoro-dashboard`.

A URL principal também serve uma dashboard integrada em `src/admin/public`, sem build, CDN ou dependências de frontend. Ela permite consultar status e logs, enviar mensagens e alternar manutenção. O Dockerfile já inclui esses arquivos ao copiar `src`.

Use a senha enviada por DM ao proprietário ou configure `ADMIN_PASSWORD`. A sessão dura até 8 horas, é revogada no logout e não sobrevive ao reinício do processo. O cookie usa `HttpOnly`, `SameSite=Strict` e `Secure` quando o acesso é HTTPS. Após 8 senhas incorretas, o login é bloqueado por até 10 minutos por endereço da conexão; atrás de proxy/túnel, esse limite pode ser compartilhado. Cabeçalhos de IP enviados pelo cliente não alteram o limite. Integrações continuam usando `TOTORO_API_SECRET` como Bearer.

Tokens em parâmetros da URL não são aceitos: use o cabeçalho `Authorization: Bearer ...` nas integrações HTTP/WS ou o cookie de sessão no navegador.

Testes da dashboard/API administrativa: `node --test tests/admin.test.js tests/dashboard.test.js`.

## Testes

```bash
npm test
```
