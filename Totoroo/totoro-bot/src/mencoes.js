'use strict';

const { sortear, normalizar, removerMencoesDeUsuario, neutralizarMencoes } = require('./util/text');
const { responder } = require('./util/reply');

/** O Totoro foi marcado diretamente? (menção de cargo, @everyone e ping de resposta não contam) */
function mencaoDireta(conteudo, botId) {
  return new RegExp(`<@!?${botId}>`).test(conteudo);
}

function textoSemMencoes(conteudo) {
  return removerMencoesDeUsuario(conteudo).replace(/\s+/g, ' ').trim();
}

function temGatilhoDeAmor(texto, gatilhosNormalizados) {
  const base = ` ${normalizar(texto)} `;
  return gatilhosNormalizados.some((g) => base.includes(` ${g} `));
}

/**
 * Prioridade:
 * 1) só a menção -> MSozinho; 2) gatilho de amor -> "Relacionado a amor";
 * 3) tem "?" -> Perguntas; 4) o resto -> Afirmações.
 */
function escolherResposta(conteudo, bancos, rnd = Math.random) {
  const texto = textoSemMencoes(conteudo);
  if (texto === '') return { regra: 'sozinho', texto: sortear(bancos.get('msozinho'), rnd) };
  const chaves = bancos.get('p_chaves');
  if (temGatilhoDeAmor(texto, bancos.get('gatilhos_amor').normalizados)) {
    return { regra: 'amor', texto: sortear(chaves.amor, rnd) };
  }
  if (texto.includes('?')) return { regra: 'pergunta', texto: sortear(chaves.perguntas, rnd) };
  return { regra: 'afirmacao', texto: sortear(chaves.afirmacoes, rnd) };
}

/** Retorna true se a mensagem era uma menção ao Totoro e foi respondida. */
async function responderMencao(message, ctx) {
  if (!mencaoDireta(message.content, ctx.botId)) return false;
  const { texto } = escolherResposta(message.content, ctx.bancos, ctx.rnd);
  const marca = texto.includes('@usuario');
  const final = neutralizarMencoes(texto).replace(/@usuario/g, () => `<@${message.author.id}>`);
  await responder(message, final, marca ? [message.author.id] : []);
  return true;
}

module.exports = { mencaoDireta, escolherResposta, responderMencao, temGatilhoDeAmor, textoSemMencoes };
