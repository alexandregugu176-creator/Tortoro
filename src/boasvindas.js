'use strict';

const CANAL_BOAS_VINDAS_ID = '1165487224855474247';
const CANAL_APRESENTACAO_ID = '1211688022299508736';
const CANAL_CHAT_ID = '1471563541181108344';

function montarMensagemBoasVindas(userId) {
  return (
    `Oii, <@${userId}>~! Seja muito bem-vindo(a) ao servidor, nya~! (｡◕‿◕｡) 🌸✨\n` +
    `Passa lá no <#${CANAL_APRESENTACAO_ID}> para conhecer os membros principais do servidor~ ` +
    `O pessoal costuma conversar bastante lá no <#${CANAL_CHAT_ID}>, vai lá dar uma olhada! ♡`
  );
}

/** Envia mensagem de boas-vindas no canal configurado quando um novo usuário entra. */
async function darBoasVindas(member, { client, config, log }) {
  if (!member || member.user?.bot) return false;
  if (config?.guildId && member.guild?.id !== config.guildId) return false;

  const userId = member.id ?? member.user?.id;
  if (!userId) return false;

  const canal = await client.channels.fetch(CANAL_BOAS_VINDAS_ID);
  if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
    log?.error?.('Canal de boas-vindas não disponível ou não é de texto.');
    return false;
  }

  await canal.send({
    content: montarMensagemBoasVindas(userId),
    allowedMentions: { parse: [], users: [userId] },
  });
  return true;
}

module.exports = {
  CANAL_BOAS_VINDAS_ID,
  CANAL_APRESENTACAO_ID,
  CANAL_CHAT_ID,
  montarMensagemBoasVindas,
  darBoasVindas,
};
