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
  return palavrasNormalizadas.some((p) => p && base.includes(` ${p} `));
}

function temGatilhoDeAmor(texto, gatilhosNormalizados) {
  return temPalavra(texto, gatilhosNormalizados);
}

function buscarGatilhoCustomizado(texto, customizados = []) {
  if (!Array.isArray(customizados) || customizados.length === 0) return null;
  const base = ` ${normalizar(texto)} `;
  for (const item of customizados) {
    const gatNorm = normalizar(item?.gatilho || '');
    if (!gatNorm) continue;
    if (base.includes(` ${gatNorm} `)) return item;
  }
  return null;
}

/**
 * Prioridade:
 * 1) só a menção -> MSozinho; 2) recurso secreto; 3) gatilhos customizados do Dashboard;
 * 4) gatilho de amor -> "Relacionado a amor"; 5) contextos extras (tristeza, jogos, saudações);
 * 6) tem "?" -> Perguntas; 7) o resto -> Afirmações.
 */
function escolherResposta(conteudo, bancos, rnd = Math.random, autorId = null, opcoes = {}) {
  const texto = textoSemMencoes(conteudo);
  if (texto === '') return { regra: 'sozinho', texto: bancos.sortear('msozinho', rnd) };

  const troncoId = opcoes.troncoId || TRONCO_ID;
  if (autorId === troncoId && texto.includes('?') && temPalavra(texto, ['down'])) {
    return { regra: 'secreto', texto: RESPOSTA_TRONCO_DOWN };
  }

  const custom = buscarGatilhoCustomizado(texto, opcoes.gatilhosCustomizados);
  if (custom) {
    if (custom.tipo === 'som') {
      return { regra: 'custom_som', som: String(custom.resposta || '').toLowerCase(), texto: null };
    }
    return { regra: 'custom_texto', texto: String(custom.resposta || '') };
  }

  if (temGatilhoDeAmor(texto, bancos.get('gatilhos_amor').normalizados)) {
    return { regra: 'amor', texto: bancos.sortear('p_chaves.amor', rnd) };
  }

  if (bancos.dados?.has?.('gatilhos_extras') && bancos.dados?.has?.('contextos')) {
    const extras = bancos.get('gatilhos_extras');
    for (const secao of ['tristeza', 'jogos', 'saudacoes']) {
      if (extras[secao]?.normalizados && temPalavra(texto, extras[secao].normalizados)) {
        return { regra: secao, texto: bancos.sortear(`contextos.${secao}`, rnd) };
      }
    }
  }

  if (texto.includes('?')) return { regra: 'pergunta', texto: bancos.sortear('p_chaves.perguntas', rnd) };
  return { regra: 'afirmacao', texto: bancos.sortear('p_chaves.afirmacoes', rnd) };
}

/** Retorna true se a mensagem era uma menção ou resposta ao Totoro e foi respondida. */
async function responderMencao(message, ctx) {
  const marcou = mencaoDireta(message.content, ctx.botId);
  const respondeu = marcou ? false : await ehRespostaAoBot(message, ctx.botId);
  if (!marcou && !respondeu) return false;

  const geral = ctx.settings?.get?.()?.geral;
  const troncoId = geral?.troncoUserId || ctx.config?.troncoUserId || TRONCO_ID;
  const gatilhosCustomizados = ctx.settings?.get?.()?.gatilhosCustomizados || [];

  const escolha = escolherResposta(message.content, ctx.bancos, ctx.rnd, message.author?.id, {
    troncoId,
    gatilhosCustomizados,
  });

  if (escolha.regra === 'custom_som' && escolha.som) {
    const canalVoz = message.member?.voice?.channel;
    if (canalVoz && ctx.sons?.tem?.(escolha.som) && ctx.voice && !ctx.voice.ocupado) {
      await ctx.voice.tocar({
        guild: message.guild,
        canalVoz,
        nome: escolha.som,
        canalTexto: message.channel,
      });
      ctx.stats?.registrarSom?.(escolha.som);
      return true;
    }
    await responder(message, `O som \`~${escolha.som}\` foi chamado, mas você precisa estar numa call (e eu livre) para eu tocar, nya~ 🎧`);
    return true;
  }

  const texto = escolha.texto || '';
  const marca = texto.includes('@usuario');
  const final = neutralizarMencoes(texto).replace(/@usuario/g, () => `<@${message.author.id}>`);
  await responder(message, final, marca ? [message.author.id] : []);
  return true;
}

module.exports = {
  mencaoDireta,
  ehRespostaAoBot,
  escolherResposta,
  responderMencao,
  temGatilhoDeAmor,
  textoSemMencoes,
  buscarGatilhoCustomizado,
};
