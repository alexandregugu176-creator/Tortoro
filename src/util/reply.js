'use strict';

const { truncar } = require('./text');

/**
 * Nenhuma resposta do Totoro pode disparar @everyone, @here ou cargos.
 * Só os ids de usuário passados em `mencionar` podem receber ping.
 */
function opcoes(conteudo, mencionar = []) {
  return {
    content: truncar(conteudo),
    allowedMentions: { parse: [], users: [...new Set(mencionar)], roles: [], repliedUser: false },
  };
}

/** Responde à mensagem (sem pingar o autor). */
function responder(message, conteudo, mencionar = []) {
  return message.reply({ ...opcoes(conteudo, mencionar), failIfNotExists: false });
}

/** Envia no canal da mensagem, sem responder. */
function enviar(message, conteudo, mencionar = []) {
  return message.channel.send(opcoes(conteudo, mencionar));
}

/** Apaga a mensagem que disparou o comando (ignora falha caso falte permissão). */
async function apagarComando(message, ctx) {
  try {
    await message.delete?.();
  } catch (e) {
    ctx?.log?.warn?.('Não consegui apagar a mensagem do comando:', e?.message);
  }
}

module.exports = { opcoes, responder, enviar, apagarComando };
