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
const { darBoasVindas } = require('./boasvindas');
const { nomesReservados } = require('./commands');
const { tratar } = require('./router');
const { log } = require('./util/log');

function main() {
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

  const bancos = new Bancos({ dir: config.caminhos.bancos });
  try {
    bancos.carregarTudo();
  } catch (e) {
    log.error(e.message);
    process.exit(1);
  }
  bancos.iniciarMonitoramento();

  const sons = new SonsStore({ config, nomesReservados });
  sons.iniciar();
  const voice = new VoiceManager({ sons, idleMs: config.limites.IDLE_MS });
  const cooldowns = new Cooldowns();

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

  const aniversarios = new Aniversarios({ config, client, log });
  const bomdia = new BomDiaAutomatico({ client, bancos, config, aniversarios });
  const ctx = { config, prefixo: config.prefixo, bancos, cooldowns, sons, voice, bomdia, aniversarios, rnd: Math.random, log, botId: null };

  client.once(Events.ClientReady, (c) => {
    ctx.botId = c.user.id;
    log.info(`Totoro online como ${c.user.tag}. Sons salvos: ${sons.lista().length}.`);
    bomdia.iniciar();
  });

  client.on(Events.MessageCreate, (message) => {
    if (!ctx.botId) return;
    tratar(message, ctx).catch((e) => log.error('Erro inesperado no tratamento da mensagem:', e));
  });

  client.on(Events.GuildMemberAdd, (member) => {
    if (!ctx.botId) return;
    darBoasVindas(member, { client, config, log }).catch((e) => log.error('Erro ao enviar boas-vindas:', e));
  });

  client.on(Events.Error, (e) => log.error('Erro do cliente Discord:', e));
  process.on('unhandledRejection', (e) => log.error('Promessa rejeitada sem tratamento:', e));

  const encerrar = (sinal) => {
    log.info(`Recebi ${sinal}; encerrando.`);
    bomdia.parar();
    bancos.parar();
    voice.sair();
    client.destroy();
    setTimeout(() => process.exit(0), 500).unref();
  };
  process.on('SIGINT', () => encerrar('SIGINT'));
  process.on('SIGTERM', () => encerrar('SIGTERM'));

  client.login(config.token).catch((e) => {
    log.error('Não consegui entrar no Discord (confira o DISCORD_TOKEN):', e);
    process.exit(1);
  });
}

main();
