'use strict';

const { neutralizarMencoes } = require('./util/text');

const CANAL_BOAS_VINDAS_ID = '1165487224855474247';
const CANAL_DESPEDIDA_ID = '1165487226298318900';
const CANAL_APRESENTACAO_ID = '1211688022299508736';
const CANAL_CHAT_ID = '1471563541181108344';

const DEFAULT_TEMPLATE =
  `Oii, <@{userId}>~! Seja muito bem-vindo(a) ao servidor, nya~! (｡◕‿◕｡) 🌸✨\n` +
  `Passa lá no <#${CANAL_APRESENTACAO_ID}> para conhecer os membros principais do servidor~ ` +
  `O pessoal costuma conversar bastante lá no <#${CANAL_CHAT_ID}>, vai lá dar uma olhada! ♡`;

const DEFAULT_FAREWELL_TEMPLATE =
  'Aww, **{userName}** saiu do servidor... vai fazer falta por aqui, nya~ (｡•́︿•̀｡)';

function montarMensagemBoasVindas(userId, template = DEFAULT_TEMPLATE, canais = {}) {
  const apresentacaoId = canais.canalApresentacaoId || CANAL_APRESENTACAO_ID;
  const chatId = canais.canalChatId || CANAL_CHAT_ID;
  return String(template || DEFAULT_TEMPLATE)
    .replaceAll('{userId}', userId)
    .replaceAll('{canalApresentacaoId}', apresentacaoId)
    .replaceAll('{canalChatId}', chatId);
}

/** Envia mensagem de boas-vindas no canal configurado quando um novo usuário entra. */
async function darBoasVindas(member, { client, config, log, settings = null }) {
  if (!member || member.user?.bot) return false;
  if (config?.guildId && member.guild?.id !== config.guildId) return false;

  const cfg = settings?.get?.()?.boasVindas;
  if (cfg && cfg.ativo === false) return false;

  const userId = member.id ?? member.user?.id;
  if (!userId) return false;

  const canalBoasVindasId = cfg?.canalBoasVindasId || CANAL_BOAS_VINDAS_ID;
  const canal = await client.channels.fetch(canalBoasVindasId);
  if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
    log?.error?.('Canal de boas-vindas não disponível ou não é de texto.');
    return false;
  }

  await canal.send({
    content: montarMensagemBoasVindas(userId, cfg?.mensagem, cfg),
    allowedMentions: { parse: [], users: [userId] },
  });
  return true;
}

function montarMensagemDespedida({ userId, userName, userTag }, template = DEFAULT_FAREWELL_TEMPLATE, bancos = null) {
  const nomeLimpo = neutralizarMencoes(userName || userTag || 'Alguém');
  const tagLimpa = neutralizarMencoes(userTag || nomeLimpo);
  if (!template && bancos?.dados?.has?.('despedida')) {
    return neutralizarMencoes(bancos.sortear('despedida')).replaceAll('@usuario', () => `**${nomeLimpo}**`);
  }
  return String(template || DEFAULT_FAREWELL_TEMPLATE)
    .replaceAll('{userId}', userId || '')
    .replaceAll('{userName}', nomeLimpo)
    .replaceAll('{userTag}', tagLimpa);
}

/** Envia mensagem de despedida no canal configurado quando um usuário sai do servidor. */
async function darDespedida(member, { client, config, bancos = null, log, settings = null }) {
  if (!member) {
    log?.warn?.('Despedida ignorada: membro ausente no evento.');
    return false;
  }
  if (member.user?.bot) {
    log?.info?.(`Despedida ignorada: ${member.user?.tag || member.id} é bot.`);
    return false;
  }
  if (config?.guildId && member.guild?.id !== config.guildId) {
    log?.warn?.(`Despedida ignorada: guild ${member.guild?.id} difere do configurado (${config.guildId}).`);
    return false;
  }

  const cfg = settings?.get?.()?.despedida;
  if (cfg && cfg.ativo === false) {
    log?.info?.('Despedida ignorada: desativada nas configurações.');
    return false;
  }

  const userId = member.id ?? member.user?.id;
  if (!userId) {
    log?.warn?.('Despedida ignorada: evento sem ID de usuário.');
    return false;
  }

  const canalDespedidaId = cfg?.canalDespedidaId || CANAL_DESPEDIDA_ID;

  const userName = member.displayName || member.user?.globalName || member.user?.username || 'Alguém';
  const userTag = member.user?.tag || userName;
  const usarBanco = cfg?.usarBanco !== false && bancos?.dados?.has?.('despedida') && (!cfg?.mensagem || cfg.mensagem === DEFAULT_FAREWELL_TEMPLATE);
  const texto = usarBanco
    ? montarMensagemDespedida({ userId, userName, userTag }, null, bancos)
    : montarMensagemDespedida({ userId, userName, userTag }, cfg?.mensagem, bancos);

  const destinos = [...new Set([canalDespedidaId, CANAL_BOAS_VINDAS_ID])];
  for (const id of destinos) {
    try {
      const canal = await client.channels.fetch(id);
      if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
        log?.error?.(`Canal de despedida ${id} não disponível ou não é de texto.`);
        continue;
      }
      await canal.send({
        content: texto,
        allowedMentions: { parse: [] },
      });
      log?.info?.(`Despedida de ${userName} enviada no canal ${id}.`);
      return true;
    } catch (e) {
      log?.error?.(`Falha ao enviar despedida no canal ${id}:`, e?.message || e);
    }
  }
  return false;
}

module.exports = {
  CANAL_BOAS_VINDAS_ID,
  CANAL_DESPEDIDA_ID,
  CANAL_APRESENTACAO_ID,
  CANAL_CHAT_ID,
  DEFAULT_TEMPLATE,
  DEFAULT_FAREWELL_TEMPLATE,
  montarMensagemBoasVindas,
  montarMensagemDespedida,
  darBoasVindas,
  darDespedida,
};
