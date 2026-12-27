'use strict';

const fs = require('node:fs');
const { Client, GatewayIntentBits, Events } = require('discord.js');
const { carregarEnv, lerConfig } = require('./config');
const { Bancos } = require('./bancos');
const { Cooldowns } = require('./cooldowns');
const { SonsStore } = require('./sounds/store');
const { VoiceManager } = require('./sounds/voice');
const { BomDiaAutomatico } = require('./bomdia');
const { Aniversarios } = require('./aniversario');
const { darBoasVindas, darDespedida } = require('./boasvindas');
const { StatsStore } = require('./stats');
const { Lembretes } = require('./lembretes');
const { SomEntradaStore, tratarMudancaVoz } = require('./sounds/entrada');
const { nomesReservados } = require('./commands');
const { tratar } = require('./router');
const { log, encaminharParaCanal } = require('./util/log');
const { AdminSettings, seedBancosDir, aplicarPresenca } = require('./admin/settings');
const { criarAdminServer } = require('./admin/server');
const { iniciarTunelCloudflare } = require('./admin/tunnel');

const CANAL_LOGS_ID = '1586821442203295764';

async function notificarAcessoDashboard({ client, ownerUserId, url, senha, log: logger = log }) {
  if (!ownerUserId || !url || !senha) return false;
  try {
    const user = await client.users.fetch(ownerUserId);
    await user.send({
      content:
        `🌸 **Totoro Dashboard Online!**\n\n` +
        `🔗 **URL:** ${url}\n` +
        `🔑 **Senha desta sessão:** ||\`${senha}\`||\n\n` +
        `_A senha e o link do Cloudflare Tunnel são gerados automaticamente toda vez que o Totoro liga._`,
    });
    logger.info(`DM com acesso do Dashboard enviada para o usuário ${ownerUserId}.`);
    return true;
  } catch (e) {
    logger.warn(`Não consegui enviar DM com o link do Dashboard para ${ownerUserId}:`, e?.message || e);
    return false;
  }
}

function main() {
  const inicioBoot = Date.now();
  carregarEnv();
  let config;
  try {
    config = lerConfig();
  } catch (e) {
    log.error(e.message);
    process.exit(1);
  }
  if (!config.remsomRoleId) log.warn('REMSOM_ROLE_ID não definido: ninguém poderá usar ~remsom.');
  fs.mkdirSync(config.caminhos.dados, { recursive: true });
  log.definirArquivo(config.caminhos.logs);
  seedBancosDir(config.caminhos.bancos, config.caminhos.bancosPadrao, log);

  const settings = new AdminSettings({ arquivo: config.caminhos.adminConfig, config, log });
  const despedidaInicial = settings.get().despedida;
  log.info(
    `Configuração de despedida carregada: ativo=${despedidaInicial.ativo !== false}, canal=${despedidaInicial.canalDespedidaId}.`,
  );

  const bancos = new Bancos({ dir: config.caminhos.bancos });
  try {
    bancos.carregarTudo();
  } catch (e) {
    log.error(e.message);
    process.exit(1);
  }
  bancos.iniciarMonitoramento();

  const sons = new SonsStore({ config, nomesReservados, settings });
  sons.iniciar();
  const voice = new VoiceManager({ sons, idleMs: config.limites.IDLE_MS });
  const cooldowns = new Cooldowns();
  const stats = new StatsStore({ arquivo: config.caminhos.stats, log });
  const somEntrada = new SomEntradaStore({ arquivo: config.caminhos.meusom, log });

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
    allowedMentions: { parse: [], repliedUser: false },
  });

  const aniversarios = new Aniversarios({ config, client, bancos, log });
  const bomdia = new BomDiaAutomatico({ client, bancos, config, aniversarios, settings });
  const lembretes = new Lembretes({ arquivo: config.caminhos.lembretes, client, log });
  const ctx = {
    config,
    prefixo: config.prefixo,
    bancos,
    cooldowns,
    sons,
    voice,
    bomdia,
    aniversarios,
    lembretes,
    stats,
    somEntrada,
    settings,
    client,
    rnd: Math.random,
    log,
    botId: null,
  };

  let adminServer = null;
  let tunel = null;
  let encerrando = false;
  let botPronto = false;
  let urlPublica = null;
  let jaNotificouInicial = false;

  const tentarNotificarDono = () => {
    if (jaNotificouInicial || !botPronto || !urlPublica || !adminServer) return;
    jaNotificouInicial = true;
    notificarAcessoDashboard({
      client,
      ownerUserId: config.admin.ownerUserId,
      url: urlPublica,
      senha: adminServer.senha,
      log,
    });
  };

  const encerrar = (sinal) => {
    if (encerrando) return;
    encerrando = true;
    log.info(`Recebi ${sinal}; encerrando.`);
    bomdia.parar();
    lembretes.parar();
    bancos.parar();
    voice.sair();
    tunel?.parar?.();
    adminServer?.parar?.().catch(() => {});
    client.destroy();
    setTimeout(() => process.exit(0), 500).unref();
  };

  if (config.admin.enabled) {
    adminServer = criarAdminServer({
      ...ctx,
      onRestart: () => encerrar('ADMIN_RESTART'),
    });
    adminServer
      .iniciar()
      .then((addr) => {
        if (!config.admin.tunnelEnabled) return;
        const localUrl = `http://127.0.0.1:${addr?.port ?? config.admin.port}`;
        return iniciarTunelCloudflare({
          localUrl,
          binDir: config.caminhos.bin,
          customPath: config.admin.cloudflaredPath,
          log,
          onUrlChange: (novaUrl) => {
            urlPublica = novaUrl;
            if (botPronto) {
              notificarAcessoDashboard({
                client,
                ownerUserId: config.admin.ownerUserId,
                url: novaUrl,
                senha: adminServer.senha,
                log,
              });
            }
          },
        }).then((t) => {
          tunel = t;
          urlPublica = t.getUrl();
          tentarNotificarDono();
        });
      })
      .catch((e) => {
        log.error('Falha ao iniciar Dashboard/Cloudflare Tunnel:', e?.message || e);
      });
  } else {
    log.warn('Dashboard remoto desativado (ADMIN_ENABLED=false).');
  }

  client.once(Events.ClientReady, async (c) => {
    ctx.botId = c.user.id;
    botPronto = true;
    aplicarPresenca(c, settings.get().presence);
    try {
      const encaminhou = await encaminharParaCanal(c, CANAL_LOGS_ID, { desde: inicioBoot });
      if (!encaminhou) log.warn(`Canal de logs ${CANAL_LOGS_ID} indisponível ou não é de texto.`);
    } catch (e) {
      log.warn(`Não consegui encaminhar logs para o canal ${CANAL_LOGS_ID}:`, e?.message || e);
    }
    log.info(`Totoro online como ${c.user.tag}. Sons salvos: ${sons.lista().length}.`);
    bomdia.iniciar();
    lembretes.iniciar();
    adminServer?.broadcastStatus();
    tentarNotificarDono();
  });

  client.on(Events.MessageCreate, (message) => {
    if (!ctx.botId) return;
    tratar(message, ctx).catch((e) => log.error('Erro inesperado no tratamento da mensagem:', e));
  });

  client.on('raw', (packet) => {
    if (packet?.t !== 'GUILD_MEMBER_ADD' && packet?.t !== 'GUILD_MEMBER_REMOVE') return;
    try {
      const d = packet.d || {};
      const user = d.user || {};
      const id = user.id || d.id;
      const username = user.username || user.global_name || user.globalName || id;
      log.info(`[debug] Gateway ${packet.t}: id=${id} bot=${user.bot} guild=${d.guild_id}`);
      if (!ctx.botId || !id) return;

      const member = {
        id,
        user: {
          ...user,
          id,
          bot: Boolean(user.bot),
          username,
          globalName: user.global_name ?? user.globalName ?? null,
          tag:
            user.discriminator && user.discriminator !== '0'
              ? `${username}#${user.discriminator}`
              : username,
        },
        displayName: d.nick || user.global_name || user.globalName || username,
        guild: { id: d.guild_id },
      };

      if (packet.t === 'GUILD_MEMBER_ADD') {
        log.info(`Evento de entrada recebido: ${member.user.tag} (guild ${d.guild_id || 'desconhecida'}).`);
        darBoasVindas(member, { client, config, log, settings }).catch((e) => log.error('Erro ao enviar boas-vindas:', e));
      } else {
        log.info(`Evento de saída recebido: ${member.user.tag} (guild ${d.guild_id || 'desconhecida'}).`);
        darDespedida(member, { client, config, bancos, log, settings }).catch((e) => log.error('Erro ao enviar despedida:', e));
      }
    } catch (e) {
      log.error('[debug] Erro no handler de membro via gateway:', e);
    }
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    if (!ctx.botId) return;
    tratarMudancaVoz(oldState, newState, ctx).catch((e) => log.error('Erro ao tratar som de entrada na call:', e));
  });

  client.on(Events.Error, (e) => log.error('Erro do cliente Discord:', e));
  process.on('unhandledRejection', (e) => log.error('Promessa rejeitada sem tratamento:', e));

  process.on('SIGINT', () => encerrar('SIGINT'));
  process.on('SIGTERM', () => encerrar('SIGTERM'));

  client.login(config.token).catch((e) => {
    log.error('Não consegui entrar no Discord (confira o DISCORD_TOKEN):', e);
    process.exit(1);
  });
}

module.exports = { notificarAcessoDashboard };

if (require.main === module) {
  main();
}
