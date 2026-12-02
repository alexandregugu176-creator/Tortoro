'use strict';

const { normalizar, removerMencoesDeUsuario, neutralizarMencoes } = require('./util/text');
const { responder } = require('./util/reply');

const TRONCO_ID = '846805378607218738';
const RESPOSTA_TRONCO_DOWN = 'Vai se fuder tronco seu maldito';

/** O Totoro foi marcado diretamente? (menção de cargo, @everyone e ping de resposta não contam) */
function mencaoDireta(conteudo, botId) {
  return new RegExp(`<@!?${botId}>`).test(conteudo);
}

/** A mensagem é uma resposta (reply) a uma mensagem enviada pelo próprio Totoro? */
async function ehRespostaAoBot(message, botId) {
  if (!botId) return false;
  if (message.mentions?.repliedUser?.id === botId) return true;
  if (!message.reference?.messageId) return false;
  const emCache = message.channel?.messages?.cache?.get?.(message.reference.messageId);
  if (emCache) return emCache.author?.id === botId;
  if (typeof message.fetchReference !== 'function') return false;
  try {
    const referenciada = await message.fetchReference();
    return referenciada?.author?.id === botId;
  } catch {
    return false;
  }
}

function textoSemMencoes(conteudo) {
  return removerMencoesDeUsuario(conteudo).replace(/\s+/g, ' ').trim();
}

function temPalavra(texto, palavrasNormalizadas) {
  const base = ` ${normalizar(texto)} `;
  return palavrasNormalizadas.some((p) => base.includes(` ${p} `));
}

function temGatilhoDeAmor(texto, gatilhosNormalizados) {
  return temPalavra(texto, gatilhosNormalizados);
}

/**
 * Prioridade:
 * 1) só a menção -> MSozinho; 2) recurso secreto; 3) gatilho de amor -> "Relacionado a amor";
 * 4) tem "?" -> Perguntas; 5) o resto -> Afirmações.
 */
function escolherResposta(conteudo, bancos, rnd = Math.random, autorId = null) {
  const texto = textoSemMencoes(conteudo);
  if (texto === '') return { regra: 'sozinho', texto: bancos.sortear('msozinho', rnd) };
  if (autorId === TRONCO_ID && texto.includes('?') && temPalavra(texto, ['down'])) {
    return { regra: 'secreto', texto: RESPOSTA_TRONCO_DOWN };
  }
  if (temGatilhoDeAmor(texto, bancos.get('gatilhos_amor').normalizados)) {
    return { regra: 'amor', texto: bancos.sortear('p_chaves.amor', rnd) };
  }
  if (texto.includes('?')) return { regra: 'pergunta', texto: bancos.sortear('p_chaves.perguntas', rnd) };
  return { regra: 'afirmacao', texto: bancos.sortear('p_chaves.afirmacoes', rnd) };
}

/** Retorna true se a mensagem era uma menção ou resposta ao Totoro e foi respondida. */
async function responderMencao(message, ctx) {
  const marcou = mencaoDireta(message.content, ctx.botId);
  const respondeu = marcou ? false : await ehRespostaAoBot(message, ctx.botId);
  if (!marcou && !respondeu) return false;
  const { texto } = escolherResposta(message.content, ctx.bancos, ctx.rnd, message.author?.id);
  const marca = texto.includes('@usuario');
  const final = neutralizarMencoes(texto).replace(/@usuario/g, () => `<@${message.author.id}>`);
  await responder(message, final, marca ? [message.author.id] : []);
  return true;
}

module.exports = { mencaoDireta, ehRespostaAoBot, escolherResposta, responderMencao, temGatilhoDeAmor, textoSemMencoes };
