'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { ChannelType } = require('discord.js');
const { WebSocketServer, WebSocket } = require('ws');
const { definicoes } = require('../bancos');
const { parseDDMM } = require('../aniversario');
const { montarMensagemBoasVindas, montarMensagemDespedida } = require('../boasvindas');
const { parseTrecho } = require('../sounds/media');
const { sortearSemRepetir } = require('../util/text');
const { UserError } = require('../util/errors');
const { compararSeguro, criarAuth } = require('./auth');
const { aplicarPresenca, PRESENCE_TYPES, VALID_STATUSES } = require('./settings');

const MAX_BODY_BYTES = 16 * 1024 * 1024;
const EH_SNOWFLAKE = /^\d{15,25}$/;
const ACOES_SHARDCLOUD = new Set(['start', 'stop', 'restart']);

const MIME_ESTATICOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function origemPermitida(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  if (!origin) return true; // clientes de API sem contexto de navegador
  const protocol = req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https:' : 'http:';
  return origin === `${protocol}//${req.headers.host}`;
}

function extrairBearer(req) {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

function enviarJson(res, status, payload, headersExtras = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headersExtras,
  });
  res.end(body);
}

async function lerJsonBody(req, limite = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limite) throw new HttpError(413, 'Payload acima do limite permitido.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'JSON inválido no corpo da requisição.');
  }
}

function gravarTextoAtomico(arquivo, conteudo) {
  const dir = path.dirname(arquivo);
  const tmp = path.join(dir, `.${path.basename(arquivo)}.tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, conteudo, 'utf8');
  fs.renameSync(tmp, arquivo);
}

function resolverGuild(client, config) {
  if (config.guildId) return client.guilds.cache.get(config.guildId) || null;
  return client.guilds.cache.first() || null;
}

function montarStatus(ctx, startedAt) {
  const { client, config, sons, voice, bomdia, settings } = ctx;
  const guild = resolverGuild(client, config);
  const estadoBomDia = bomdia.lerEstado();
  const canalVozId = voice.canalDeVozId();
  const canalVoz = canalVozId && guild ? guild.channels.cache.get(canalVozId) : null;
  const mem = process.memoryUsage();
  const cfg = settings.get();

  return {
    online: Boolean(client.isReady?.()),
    botTag: client.user?.tag || null,
    botId: client.user?.id || ctx.botId || null,
    ping: Number.isFinite(client.ws?.ping) && client.ws.ping >= 0 ? Math.round(client.ws.ping) : null,
    uptimeMs: Date.now() - startedAt,
    startedAt: new Date(startedAt).toISOString(),
    memoryMB: Math.round(mem.rss / (1024 * 1024)),
    nodeVersion: process.version,
    guild: guild
      ? { id: guild.id, name: guild.name, memberCount: guild.memberCount ?? null }
      : null,
    maintenance: cfg.maintenance,
    presence: cfg.presence,
    voice: {
      connected: voice.estaNaCall(),
      channelId: canalVozId,
      channelName: canalVoz?.name || null,
      playing: voice.tocandoAgora,
      busy: voice.ocupado,
      idleMs: config.limites.IDLE_MS,
    },
    sounds: {
      count: sons.lista().length,
      max: typeof sons.maxSons === 'function' ? sons.maxSons() : config.limites.MAX_SONS,
    },
    bomDia: {
      channelId: config.bomdiaChannelId,
      hour: config.horaBomDia,
      timezone: config.fuso,
      ultimoDia: estadoBomDia.ultimoDia || null,
      ultimaMensagem: estadoBomDia.ultimaMensagem || null,
    },
    geral: cfg.geral,
    lembretesCount: ctx.lembretes?.lerTodos?.().length ?? 0,
    bancosCount: Object.keys(definicoes).length,
    cooldownsCount: ctx.cooldowns?.ate?.size ?? 0,
  };
}

function listarCanais(guild) {
  if (!guild) return { text: [], voice: [] };
  const text = [];
  const voice = [];
  for (const ch of guild.channels.cache.values()) {
    if (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement) {
      text.push({ id: ch.id, name: ch.name, position: ch.rawPosition ?? 0 });
    } else if (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice) {
      voice.push({
        id: ch.id,
        name: ch.name,
        position: ch.rawPosition ?? 0,
        memberCount: ch.members?.size ?? 0,
      });
    }
  }
  text.sort((a, b) => a.position - b.position);
  voice.sort((a, b) => a.position - b.position);
  return { text, voice };
}

function contentTypeAudio(arquivo) {
  if (arquivo.endsWith('.ogg') || arquivo.endsWith('.opus')) return 'audio/ogg';
  if (arquivo.endsWith('.mp3')) return 'audio/mpeg';
  if (arquivo.endsWith('.wav')) return 'audio/wav';
  if (arquivo.endsWith('.m4a')) return 'audio/mp4';
  return 'application/octet-stream';
}

async function chamarShardCloud(adminCfg, method, suffix) {
  const configured = Boolean(adminCfg.shardcloudApiKey && adminCfg.shardcloudAppId);
  if (!configured) {
    return { configured: false, ok: false, status: 200, error: 'SHARDCLOUD_API_KEY / SHARDCLOUD_BOT_APP_ID não configurados.' };
  }
  const url = `${adminCfg.shardcloudApiBase}${suffix}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${adminCfg.shardcloudApiKey}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { configured: true, ok: res.ok, status: res.status, data };
  } catch (e) {
    return { configured: true, ok: false, status: 502, error: e?.message || 'Falha ao contatar API da Shard Cloud.' };
  } finally {
    clearTimeout(timer);
  }
}

function tentarServirEstatico(publicDir, reqPath, res) {
  if (!publicDir || !fs.existsSync(publicDir)) return false;
  const raiz = path.resolve(publicDir);
  const limpo = reqPath === '/' ? '/index.html' : reqPath;
  const alvo = path.resolve(raiz, `.${limpo}`);
  if (!alvo.startsWith(`${raiz}${path.sep}`)) return false;

  let arquivo = alvo;
  if (!fs.existsSync(arquivo) || fs.statSync(arquivo).isDirectory()) {
    if (path.extname(reqPath)) return false;
    arquivo = path.join(raiz, 'index.html');
    if (!fs.existsSync(arquivo)) return false;
  }

  const ext = path.extname(arquivo).toLowerCase();
  const stat = fs.statSync(arquivo);
  res.writeHead(200, {
    'Content-Type': MIME_ESTATICOS[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(arquivo).pipe(res);
  return true;
}

function criarAdminServer(ctx) {
  const { config, log, onRestart } = ctx;
  const startedAt = Date.now();
  const clientesWs = new Map();
  const auth = criarAuth({ password: config.admin.password });

  const estaAutorizado = (req) => {
    if (auth.estaAutenticado(req)) return true;
    if (config.admin.secret && compararSeguro(extrairBearer(req), config.admin.secret)) return true;
    return false;
  };

  const broadcast = (event, data) => {
    if (clientesWs.size === 0) return;
    const msg = JSON.stringify({ event, data });
    for (const [ws, req] of clientesWs) {
      if (!estaAutorizado(req)) {
        ws.close(1008, 'Sessão encerrada.');
        continue;
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(msg);
    }
  };

  const broadcastStatus = () => broadcast('status:update', montarStatus(ctx, startedAt));

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const rawPath = urlObj.pathname;
    const method = (req.method || 'GET').toUpperCase();
    // Normaliza /api/bot/... para /admin/... para servir diretamente o mesmo build do frontend
    const pathname = rawPath.startsWith('/api/bot/') ? `/admin${rawPath.slice(8)}` : rawPath;

    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !origemPermitida(req)) {
        return enviarJson(res, 403, { error: 'Origem não permitida.' });
      }
      if (method === 'GET' && rawPath === '/health') {
        return enviarJson(res, 200, { ok: true, service: 'totoro-bot-admin' });
      }

      // --- Autenticação do painel (senha aleatória / cookie de sessão) ---
      if (method === 'GET' && rawPath === '/api/auth/me') {
        return enviarJson(res, 200, { authenticated: auth.estaAutenticado(req) });
      }

      if (method === 'POST' && rawPath === '/api/auth/login') {
        const body = await lerJsonBody(req, 4096);
        const r = auth.tentarLogin(req, body);
        const headers = r.cookie ? { 'Set-Cookie': r.cookie } : {};
        return enviarJson(res, r.status, r.body, headers);
      }

      if (method === 'POST' && rawPath === '/api/auth/logout') {
        const cookie = auth.logoutCookie(req);
        for (const [ws, wsReq] of clientesWs) {
          if (!estaAutorizado(wsReq)) ws.close(1008, 'Sessão encerrada.');
        }
        return enviarJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
      }

      // --- Shard Cloud Infraestrutura (opcional) ---
      if (rawPath.startsWith('/api/shardcloud/')) {
        if (!estaAutorizado(req)) return enviarJson(res, 401, { error: 'Não autorizado.' });
        const acao = rawPath.slice('/api/shardcloud/'.length);
        const appId = encodeURIComponent(config.admin.shardcloudAppId);
        if (method === 'GET' && acao === 'status') {
          const r = await chamarShardCloud(config.admin, 'GET', `/apps/${appId}`);
          return enviarJson(res, r.configured ? (r.ok ? 200 : r.status) : 200, r);
        }
        if (method === 'GET' && acao === 'logs') {
          const r = await chamarShardCloud(config.admin, 'GET', `/apps/${appId}/logs`);
          return enviarJson(res, r.configured ? (r.ok ? 200 : r.status) : 200, r);
        }
        if (method === 'POST' && ACOES_SHARDCLOUD.has(acao)) {
          const r = await chamarShardCloud(config.admin, 'POST', `/apps/${appId}/${acao}`);
          return enviarJson(res, r.ok ? 200 : r.status, r);
        }
        return enviarJson(res, 404, { error: 'Rota Shard Cloud não encontrada.' });
      }

      // --- Frontend estático (build do Dashboard) ---
      if (pathname !== '/admin' && !pathname.startsWith('/admin/')) {
        if (method === 'GET' && !rawPath.startsWith('/api/') && tentarServirEstatico(config.caminhos.dashboardPublic, rawPath, res)) {
          return;
        }
        return enviarJson(res, 404, { error: 'Rota não encontrada.' });
      }

      if (!estaAutorizado(req)) {
        return enviarJson(res, 401, { error: 'Não autorizado.' });
      }

      // --- Status & Logs ---
      if (method === 'GET' && pathname === '/admin/status') {
        return enviarJson(res, 200, montarStatus(ctx, startedAt));
      }

      if (method === 'GET' && pathname === '/admin/logs') {
        const limit = Number(urlObj.searchParams.get('limit') || 200);
        const level = (urlObj.searchParams.get('level') || '').trim().toLowerCase();
        const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();
        let logs = log.recentes(limit);
        if (level && level !== 'all') logs = logs.filter((l) => l.level === level);
        if (q) logs = logs.filter((l) => l.message.toLowerCase().includes(q));
        return enviarJson(res, 200, { logs });
      }

      // --- Discord: Canais, Mensagens & Presença ---
      if (method === 'GET' && pathname === '/admin/discord/channels') {
        const guild = resolverGuild(ctx.client, config);
        return enviarJson(res, 200, listarCanais(guild));
      }

      const matchCanalMsgs = pathname.match(/^\/admin\/discord\/channels\/(\d{15,25})\/messages$/);
      if (method === 'GET' && matchCanalMsgs) {
        const canal = await ctx.client.channels.fetch(matchCanalMsgs[1]).catch(() => null);
        if (!canal?.isTextBased?.() || !canal.messages?.fetch) {
          throw new HttpError(404, 'Canal de texto não encontrado.');
        }
        if (config.guildId && canal.guildId !== config.guildId) {
          throw new HttpError(403, 'Canal pertence a outro servidor.');
        }
        const limit = Math.max(1, Math.min(50, Number(urlObj.searchParams.get('limit') || 30)));
        const msgs = await canal.messages.fetch({ limit });
        const lista = [...msgs.values()]
          .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
          .map((m) => ({
            id: m.id,
            author: m.member?.displayName || m.author?.username || 'Desconhecido',
            authorId: m.author?.id || null,
            isBot: Boolean(m.author?.bot),
            content: m.content || '',
            createdAt: m.createdAt.toISOString(),
            attachments: [...(m.attachments?.values?.() || [])].map((a) => ({ name: a.name, url: a.url })),
          }));
        return enviarJson(res, 200, { messages: lista });
      }

      if (method === 'POST' && pathname === '/admin/discord/messages') {
        const body = await lerJsonBody(req);
        const channelId = String(body.channelId || '').trim();
        const content = String(body.content || '').trim();
        const replyToId = body.replyToId ? String(body.replyToId).trim() : null;
        const allowMentions = Boolean(body.allowMentions);

        if (!EH_SNOWFLAKE.test(channelId)) throw new HttpError(400, 'ID de canal inválido.');
        if (!content || content.length > 2000) throw new HttpError(400, 'Mensagem deve ter entre 1 e 2000 caracteres.');
        if (replyToId && !EH_SNOWFLAKE.test(replyToId)) throw new HttpError(400, 'ID da mensagem de resposta inválido.');

        const canal = await ctx.client.channels.fetch(channelId).catch(() => null);
        if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
          throw new HttpError(404, 'Canal de texto indisponível.');
        }
        if (config.guildId && canal.guildId !== config.guildId) {
          throw new HttpError(403, 'Canal pertence a outro servidor.');
        }

        const opcoes = {
          content,
          allowedMentions: allowMentions ? { parse: ['users', 'roles'] } : { parse: [] },
        };
        if (replyToId) opcoes.reply = { messageReference: replyToId, failIfNotExists: false };

        const enviada = await canal.send(opcoes);
        log.info(`[admin] Mensagem enviada em #${canal.name || channelId}: "${content.slice(0, 60)}"`);
        return enviarJson(res, 200, { ok: true, id: enviada.id, channelId, content: enviada.content });
      }

      if (method === 'POST' && pathname === '/admin/discord/presence') {
        const body = await lerJsonBody(req);
        const status = VALID_STATUSES.has(body.status) ? body.status : 'online';
        const type = Object.hasOwn(PRESENCE_TYPES, body.type) ? body.type : 'Listening';
        const text = String(body.text || '').trim().slice(0, 128);
        ctx.settings.atualizar({ presence: { status, type, text } });
        aplicarPresenca(ctx.client, { status, type, text });
        log.info(`[admin] Presença atualizada: [${status}] ${type} "${text}"`);
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, presence: ctx.settings.get().presence });
      }

      // --- Soundboard & Voz ---
      if (method === 'GET' && pathname === '/admin/sounds') {
        const sounds = ctx.sons.lista().map((nome) => {
          const info = ctx.sons.obter(nome);
          const caminho = ctx.sons.caminho(nome);
          let sizeBytes = 0;
          try {
            if (caminho) sizeBytes = fs.statSync(caminho).size;
          } catch {
            /* ignora */
          }
          const plays = ctx.stats?.playsDeSom?.(nome) ?? 0;
          return { nome, ...info, sizeBytes, plays };
        });
        const max = typeof ctx.sons.maxSons === 'function' ? ctx.sons.maxSons() : config.limites.MAX_SONS;
        return enviarJson(res, 200, { sounds, max });
      }

      const matchSomAudio = pathname.match(/^\/admin\/sounds\/([a-z0-9-]+)\/audio$/);
      if (method === 'GET' && matchSomAudio) {
        const nome = matchSomAudio[1];
        const caminho = ctx.sons.caminho(nome);
        if (!caminho || !fs.existsSync(caminho)) throw new HttpError(404, 'Som não encontrado.');
        const stat = fs.statSync(caminho);
        res.writeHead(200, {
          'Content-Type': contentTypeAudio(caminho),
          'Content-Length': stat.size,
          'Cache-Control': 'private, max-age=60',
        });
        return fs.createReadStream(caminho).pipe(res);
      }

      if (method === 'POST' && pathname === '/admin/sounds') {
        const body = await lerJsonBody(req);
        const nome = String(body.nome || '').trim();
        const recorte = body.trim ? parseTrecho(String(body.trim)) : { inicio: null, fim: null };
        let criado;
        if (body.fileBase64) {
          const cleanB64 = String(body.fileBase64).replace(/^data:[^;]+;base64,/, '');
          const buffer = Buffer.from(cleanB64, 'base64');
          criado = await ctx.sons.adicionarBuffer({
            nome,
            buffer,
            autorId: 'admin-dashboard',
            inicio: recorte.inicio,
            fim: recorte.fim,
          });
        } else if (body.url) {
          criado = await ctx.sons.adicionar({
            nome,
            url: String(body.url).trim(),
            autorId: 'admin-dashboard',
            inicio: recorte.inicio,
            fim: recorte.fim,
          });
        } else {
          throw new HttpError(400, 'Informe "url" ou "fileBase64" para adicionar o som.');
        }
        log.info(`[admin] Som "${criado.nome}" adicionado ao soundboard (${criado.duracao.toFixed(1)}s).`);
        broadcastStatus();
        return enviarJson(res, 201, { ok: true, sound: criado });
      }

      const matchSomDel = pathname.match(/^\/admin\/sounds\/([a-z0-9-]+)$/);
      if (method === 'DELETE' && matchSomDel) {
        const nome = matchSomDel[1];
        if (ctx.voice.tocandoAgora && ctx.voice.tocandoAgora === nome) {
          throw new HttpError(409, 'Esse som está tocando agora. Aguarde terminar antes de remover.');
        }
        const removido = await ctx.sons.remover(nome);
        log.warn(`[admin] Som "${removido}" removido do soundboard.`);
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, removido });
      }

      if (method === 'POST' && pathname === '/admin/voice/play') {
        const body = await lerJsonBody(req);
        const channelId = String(body.channelId || '').trim();
        const nome = String(body.nome || '').trim().toLowerCase();
        if (!EH_SNOWFLAKE.test(channelId)) throw new HttpError(400, 'ID de canal de voz inválido.');
        if (!ctx.sons.tem(nome)) throw new HttpError(404, `Som "${nome}" não encontrado.`);
        if (ctx.voice.ocupado) throw new HttpError(409, 'O Totoro já está tocando um som no momento.');

        const guild = resolverGuild(ctx.client, config);
        if (!guild) throw new HttpError(503, 'Bot ainda não conectado ao servidor.');
        const canalVoz = await guild.channels.fetch(channelId).catch(() => null);
        if (!canalVoz || (canalVoz.type !== ChannelType.GuildVoice && canalVoz.type !== ChannelType.GuildStageVoice)) {
          throw new HttpError(404, 'Canal de voz não encontrado.');
        }

        const canalAviso = await ctx.client.channels.fetch(config.bomdiaChannelId).catch(() => null);
        log.info(`[admin] Tocando som "${nome}" no canal de voz #${canalVoz.name}.`);
        ctx.voice
          .tocar({ guild, canalVoz, nome, canalTexto: canalAviso })
          .then(() => {
            ctx.stats?.registrarSom?.(nome);
            broadcastStatus();
          })
          .catch((e) => {
            log.warn(`[admin] Falha ao reproduzir "${nome}":`, e?.message || e);
            broadcastStatus();
          });
        setTimeout(broadcastStatus, 250).unref();
        return enviarJson(res, 200, { ok: true, nome, channelId });
      }

      if (method === 'POST' && pathname === '/admin/voice/random') {
        const body = await lerJsonBody(req);
        const channelId = String(body.channelId || '').trim();
        if (!EH_SNOWFLAKE.test(channelId)) throw new HttpError(400, 'ID de canal de voz inválido.');
        const lista = ctx.sons.lista();
        if (!lista.length) throw new HttpError(400, 'Nenhum som cadastrado no soundboard.');
        if (ctx.voice.ocupado) throw new HttpError(409, 'O Totoro já está tocando um som no momento.');

        const guild = resolverGuild(ctx.client, config);
        if (!guild) throw new HttpError(503, 'Bot ainda não conectado ao servidor.');
        const canalVoz = await guild.channels.fetch(channelId).catch(() => null);
        if (!canalVoz || (canalVoz.type !== ChannelType.GuildVoice && canalVoz.type !== ChannelType.GuildStageVoice)) {
          throw new HttpError(404, 'Canal de voz não encontrado.');
        }

        const nome = sortearSemRepetir(lista, []);
        const canalAviso = await ctx.client.channels.fetch(config.bomdiaChannelId).catch(() => null);
        log.info(`[admin] Tocando som aleatório "${nome}" em #${canalVoz.name}.`);
        ctx.voice
          .tocar({ guild, canalVoz, nome, canalTexto: canalAviso })
          .then(() => {
            ctx.stats?.registrarSom?.(nome);
            broadcastStatus();
          })
          .catch((e) => {
            log.warn(`[admin] Falha ao reproduzir "${nome}":`, e?.message || e);
            broadcastStatus();
          });
        setTimeout(broadcastStatus, 250).unref();
        return enviarJson(res, 200, { ok: true, nome, channelId });
      }

      if (method === 'POST' && pathname === '/admin/voice/stop') {
        const parou = ctx.voice.pararSom?.() ?? false;
        log.info(`[admin] Reprodução de áudio interrompida (${parou ? 'parado' : 'nada tocando'}).`);
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, stopped: parou });
      }

      if (method === 'POST' && pathname === '/admin/voice/leave') {
        ctx.voice.sair();
        log.info('[admin] Totoro desconectado da call de voz.');
        broadcastStatus();
        return enviarJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/admin/som-entrada') {
        return enviarJson(res, 200, { temas: ctx.somEntrada?.lerTodos?.() || {} });
      }

      if (method === 'POST' && pathname === '/admin/som-entrada') {
        if (!ctx.somEntrada) throw new HttpError(503, 'Sistema de som de entrada indisponível.');
        const body = await lerJsonBody(req);
        const userId = String(body.userId || '').trim();
        const nome = String(body.nome || '').trim().toLowerCase();
        if (!EH_SNOWFLAKE.test(userId)) throw new HttpError(400, 'ID de usuário inválido.');
        if (!ctx.sons.tem(nome)) throw new HttpError(404, `Som "${nome}" não encontrado.`);
        ctx.somEntrada.definir(userId, nome);
        log.info(`[admin] Som de entrada de ${userId} definido para "${nome}".`);
        return enviarJson(res, 200, { ok: true, userId, nome });
      }

      const matchSomEntradaDel = pathname.match(/^\/admin\/som-entrada\/(\d{15,25})$/);
      if (method === 'DELETE' && matchSomEntradaDel) {
        ctx.somEntrada?.remover?.(matchSomEntradaDel[1]);
        log.warn(`[admin] Som de entrada removido para ${matchSomEntradaDel[1]}.`);
        return enviarJson(res, 200, { ok: true, userId: matchSomEntradaDel[1] });
      }

      // --- Bancos de Texto ---
      if (method === 'GET' && pathname === '/admin/bancos') {
        const bancos = Object.entries(definicoes).map(([nome, def]) => ({
          nome,
          arquivo: def.arquivo,
          assinatura: ctx.bancos.assinaturas.get(nome) || null,
        }));
        return enviarJson(res, 200, { bancos });
      }

      const matchBanco = pathname.match(/^\/admin\/bancos\/([a-z0-9_]+)$/);
      if (matchBanco) {
        const nome = matchBanco[1];
        if (!Object.hasOwn(definicoes, nome)) throw new HttpError(404, `Banco "${nome}" não existe.`);
        const def = definicoes[nome];
        const arquivo = path.join(config.caminhos.bancos, def.arquivo);

        if (method === 'GET') {
          const content = fs.readFileSync(arquivo, 'utf8');
          return enviarJson(res, 200, { nome, arquivo: def.arquivo, content });
        }

        if (method === 'PUT') {
          const body = await lerJsonBody(req);
          if (typeof body.content !== 'string') throw new HttpError(400, 'Campo "content" deve ser texto.');
          const dados = def.ler(body.content);
          def.validar(dados);
          gravarTextoAtomico(arquivo, body.content);
          const ok = ctx.bancos.recarregar(nome);
          if (!ok) throw new HttpError(500, 'Arquivo salvo, mas falhou ao recarregar na memória.');
          log.info(`[admin] Banco ${def.arquivo} editado, validado e recarregado.`);
          return enviarJson(res, 200, { ok: true, nome, arquivo: def.arquivo });
        }
      }

      // --- Automações, Aniversários & Operação ---
      if (method === 'POST' && pathname === '/admin/bomdia/trigger') {
        const mensagem = await ctx.bomdia.enviarTeste();
        return enviarJson(res, 200, { ok: true, mensagem });
      }

      if (method === 'GET' && pathname === '/admin/aniversarios') {
        return enviarJson(res, 200, { aniversarios: ctx.aniversarios.lerTodos() });
      }

      if (method === 'POST' && pathname === '/admin/aniversarios') {
        const body = await lerJsonBody(req);
        const userId = String(body.userId || '').trim();
        const data = parseDDMM(body.data);
        if (!EH_SNOWFLAKE.test(userId)) throw new HttpError(400, 'ID de usuário inválido (use o Snowflake numérico do Discord).');
        if (!data) throw new HttpError(400, 'Data inválida. Use o formato DD/MM.');
        ctx.aniversarios.registrar(userId, data.dia, data.mes);
        log.info(`[admin] Aniversário registrado para ${userId} (${String(data.dia).padStart(2, '0')}/${String(data.mes).padStart(2, '0')}).`);
        return enviarJson(res, 200, { ok: true, userId, ...data });
      }

      const matchAnivDel = pathname.match(/^\/admin\/aniversarios\/(\d{15,25})$/);
      if (method === 'DELETE' && matchAnivDel) {
        const userId = matchAnivDel[1];
        ctx.aniversarios.remover(userId);
        log.warn(`[admin] Aniversário removido para ${userId}.`);
        return enviarJson(res, 200, { ok: true, userId });
      }

      if (method === 'GET' && pathname === '/admin/boasvindas') {
        return enviarJson(res, 200, ctx.settings.get().boasVindas);
      }

      if (method === 'PUT' && pathname === '/admin/boasvindas') {
        const body = await lerJsonBody(req);
        const atual = ctx.settings.get().boasVindas;
        const proximo = {
          ativo: typeof body.ativo === 'boolean' ? body.ativo : atual.ativo,
          canalBoasVindasId: EH_SNOWFLAKE.test(String(body.canalBoasVindasId || '').trim())
            ? String(body.canalBoasVindasId).trim()
            : atual.canalBoasVindasId,
          canalApresentacaoId: EH_SNOWFLAKE.test(String(body.canalApresentacaoId || '').trim())
            ? String(body.canalApresentacaoId).trim()
            : atual.canalApresentacaoId,
          canalChatId: EH_SNOWFLAKE.test(String(body.canalChatId || '').trim())
            ? String(body.canalChatId).trim()
            : atual.canalChatId,
          mensagem: typeof body.mensagem === 'string' && body.mensagem.trim() ? body.mensagem : atual.mensagem,
        };
        ctx.settings.atualizar({ boasVindas: proximo });
        log.info('[admin] Configuração de boas-vindas atualizada.');
        return enviarJson(res, 200, { ok: true, boasVindas: proximo });
      }

      if (method === 'POST' && pathname === '/admin/boasvindas/test') {
        const bv = ctx.settings.get().boasVindas;
        const canal = await ctx.client.channels.fetch(bv.canalBoasVindasId).catch(() => null);
        if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
          throw new HttpError(404, 'Canal de boas-vindas indisponível.');
        }
        const userId = config.admin.ownerUserId || ctx.botId || '000000000000000000';
        const conteudo = `[TESTE] ${montarMensagemBoasVindas(userId, bv.mensagem, bv)}`;
        await canal.send({ content: conteudo, allowedMentions: { parse: [] } });
        log.info(`[admin] Mensagem de teste de boas-vindas enviada em #${canal.name || bv.canalBoasVindasId}.`);
        return enviarJson(res, 200, { ok: true, conteudo });
      }

      if (method === 'GET' && pathname === '/admin/despedida') {
        return enviarJson(res, 200, ctx.settings.get().despedida);
      }

      if (method === 'PUT' && pathname === '/admin/despedida') {
        const body = await lerJsonBody(req);
        const atual = ctx.settings.get().despedida;
        const proximo = {
          ativo: typeof body.ativo === 'boolean' ? body.ativo : atual.ativo,
          canalDespedidaId: EH_SNOWFLAKE.test(String(body.canalDespedidaId || '').trim())
            ? String(body.canalDespedidaId).trim()
            : atual.canalDespedidaId,
          mensagem: typeof body.mensagem === 'string' && body.mensagem.trim() ? body.mensagem : atual.mensagem,
          usarBanco: typeof body.usarBanco === 'boolean' ? body.usarBanco : atual.usarBanco,
        };
        ctx.settings.atualizar({ despedida: proximo });
        log.info('[admin] Configuração de despedida atualizada.');
        return enviarJson(res, 200, { ok: true, despedida: proximo });
      }

      if (method === 'POST' && pathname === '/admin/despedida/test') {
        const desp = ctx.settings.get().despedida;
        const canal = await ctx.client.channels.fetch(desp.canalDespedidaId).catch(() => null);
        if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
          throw new HttpError(404, 'Canal de despedida indisponível.');
        }
        const conteudo = `[TESTE] ${montarMensagemDespedida({ userId: config.admin.ownerUserId || '0', userName: 'TotoroTester', userTag: 'TotoroTester#0001' }, desp.mensagem, ctx.bancos)}`;
        await canal.send({ content: conteudo, allowedMentions: { parse: [] } });
        log.info(`[admin] Mensagem de teste de despedida enviada em #${canal.name || desp.canalDespedidaId}.`);
        return enviarJson(res, 200, { ok: true, conteudo });
      }

      if (method === 'GET' && pathname === '/admin/settings/geral') {
        return enviarJson(res, 200, ctx.settings.get().geral);
      }

      if (method === 'PUT' && pathname === '/admin/settings/geral') {
        const body = await lerJsonBody(req);
        const atual = ctx.settings.get().geral;
        const maxSons = body.maxSons !== undefined ? Number(body.maxSons) : atual.maxSons;
        if (!Number.isInteger(maxSons) || maxSons < 1 || maxSons > 200) {
          throw new HttpError(400, 'maxSons deve ser um inteiro entre 1 e 200.');
        }
        const proximo = {
          cargoBomDiaId: EH_SNOWFLAKE.test(String(body.cargoBomDiaId || '').trim())
            ? String(body.cargoBomDiaId).trim()
            : atual.cargoBomDiaId,
          kennyUserId: EH_SNOWFLAKE.test(String(body.kennyUserId || '').trim())
            ? String(body.kennyUserId).trim()
            : atual.kennyUserId,
          troncoUserId: EH_SNOWFLAKE.test(String(body.troncoUserId || '').trim())
            ? String(body.troncoUserId).trim()
            : atual.troncoUserId,
          maxSons,
          apagarComandosSom: typeof body.apagarComandosSom === 'boolean' ? body.apagarComandosSom : atual.apagarComandosSom,
          somEntradaAtivo: typeof body.somEntradaAtivo === 'boolean' ? body.somEntradaAtivo : atual.somEntradaAtivo,
        };
        ctx.settings.atualizar({ geral: proximo });
        log.info('[admin] Configurações gerais atualizadas.');
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, geral: proximo });
      }

      if (method === 'GET' && pathname === '/admin/gatilhos') {
        return enviarJson(res, 200, { gatilhos: ctx.settings.get().gatilhosCustomizados || [] });
      }

      if (method === 'PUT' && pathname === '/admin/gatilhos') {
        const body = await lerJsonBody(req);
        if (!Array.isArray(body.gatilhos)) throw new HttpError(400, 'Campo "gatilhos" deve ser uma lista.');
        const limpos = body.gatilhos
          .map((g, idx) => ({
            id: String(g?.id || `g-${Date.now()}-${idx}`).slice(0, 40),
            gatilho: String(g?.gatilho || '').trim().slice(0, 80),
            tipo: g?.tipo === 'som' ? 'som' : 'texto',
            resposta: String(g?.resposta || '').trim().slice(0, 1000),
          }))
          .filter((g) => g.gatilho && g.resposta);
        ctx.settings.atualizar({ gatilhosCustomizados: limpos });
        log.info(`[admin] Gatilhos customizados atualizados (${limpos.length} ativo(s)).`);
        return enviarJson(res, 200, { ok: true, gatilhos: limpos });
      }

      if (method === 'GET' && pathname === '/admin/stats') {
        return enviarJson(res, 200, ctx.stats?.resumo?.() || { elogios: [], xingamentos: [], implicadas: [], sons: [] });
      }

      if (method === 'POST' && pathname === '/admin/stats/clear') {
        ctx.stats?.zerar?.();
        log.warn('[admin] Placar/estatísticas zerado pelo Dashboard.');
        return enviarJson(res, 200, { ok: true });
      }

      if (method === 'GET' && pathname === '/admin/lembretes') {
        return enviarJson(res, 200, { lembretes: ctx.lembretes?.lerTodos?.() || [] });
      }

      const matchLembreteDel = pathname.match(/^\/admin\/lembretes\/([A-Za-z0-9_-]+)$/);
      if (method === 'DELETE' && matchLembreteDel) {
        const ok = ctx.lembretes?.remover?.(matchLembreteDel[1]) ?? false;
        if (!ok) throw new HttpError(404, 'Lembrete não encontrado.');
        log.warn(`[admin] Lembrete ${matchLembreteDel[1]} removido.`);
        return enviarJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/admin/cooldowns/clear') {
        const total = ctx.cooldowns.ate.size;
        ctx.cooldowns.ate.clear();
        log.warn(`[admin] Cooldowns em memória limpos (${total} entradas removidas).`);
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, cleared: total });
      }

      if (method === 'POST' && pathname === '/admin/bot/maintenance') {
        const body = await lerJsonBody(req);
        const maintenance = Boolean(body.enabled);
        ctx.settings.atualizar({ maintenance });
        log.warn(`[admin] Modo manutenção ${maintenance ? 'ATIVADO' : 'DESATIVADO'}.`);
        broadcastStatus();
        return enviarJson(res, 200, { ok: true, maintenance });
      }

      if (method === 'POST' && pathname === '/admin/bot/restart') {
        log.warn('[admin] Reinício solicitado via Dashboard.');
        enviarJson(res, 202, { ok: true, message: 'Reiniciando processo do bot...' });
        setTimeout(() => onRestart?.(), 150).unref();
        return;
      }

      return enviarJson(res, 404, { error: 'Endpoint administrativo não encontrado.' });
    } catch (e) {
      if (e instanceof HttpError) return enviarJson(res, e.status, { error: e.message });
      if (e instanceof UserError) return enviarJson(res, 400, { error: e.message });
      if (e?.message && pathname.startsWith('/admin/bancos/')) {
        return enviarJson(res, 400, { error: e.message });
      }
      log.error('Erro na API administrativa:', e);
      return enviarJson(res, 500, { error: 'Erro interno no servidor do bot.' });
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    if (urlObj.pathname !== '/ws' || !origemPermitida(req) || !estaAutorizado(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    clientesWs.set(ws, req);
    ws.send(
      JSON.stringify({
        event: 'init',
        data: {
          bridgeConnected: true,
          status: montarStatus(ctx, startedAt),
          logs: log.recentes(100),
        },
      }),
    );
    ws.on('close', () => clientesWs.delete(ws));
  });

  const unsubLog = log.subscribe((entry) => broadcast('log:new', entry));
  const timerStatus = setInterval(broadcastStatus, 5_000);
  timerStatus.unref?.();

  return {
    server,
    wss,
    senha: auth.senha,
    broadcastStatus,
    iniciar: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.admin.port, config.admin.host, () => {
          server.off('error', reject);
          const addr = server.address();
          log.info(`Dashboard/API ativo em http://${config.admin.host}:${addr?.port ?? config.admin.port}`);
          resolve(addr);
        });
      }),
    parar: () => {
      unsubLog();
      clearInterval(timerStatus);
      for (const ws of clientesWs.keys()) ws.close();
      wss.close();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

module.exports = { criarAdminServer };
