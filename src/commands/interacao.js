'use strict';

const { neutralizarMencoes, idsMencionados, removerMencoesDeUsuario, formatarDuracao } = require('../util/text');
const { responder, enviar, apagarComando } = require('../util/reply');
const { UserError } = require('../util/errors');

const MIN = 60 * 1000;
const MAX_TEXTO_IMPLICAR = 300;

/** Ids marcados que são mesmo usuários resolvidos pelo Discord. */
function alvosDe(message) {
  return idsMencionados(message.content).filter((id) => message.mentions?.users?.has(id));
}

function avisoDeEspera(r, verbo) {
  const quem = r.rotulo === 'alvo' ? 'Calminha~ Essa pessoa já foi alvo há pouquinho' : 'Calma aí, nya~';
  return `${quem}! Tenta ${verbo} de novo em ${formatarDuracao(r.restanteMs)}~ (´• ω •\`)`;
}

/** ~elogiar e ~xingar: dois sorteios independentes (frase-modelo e expressão). */
function montarFrase(ctx, tipo, alvoId) {
  const modelo = ctx.bancos.sortear(tipo === 'elogio' ? 'modelos.elogios' : 'modelos.xingamentos', ctx.rnd);
  const expressao = ctx.bancos.sortear(tipo === 'elogio' ? 'elogios' : 'xingamentos', ctx.rnd);
  const marcador = tipo === 'elogio' ? '{elogio}' : '{xingamento}';
  return modelo
    .replaceAll('@usuario', () => `<@${alvoId}>`)
    .replaceAll(marcador, () => neutralizarMencoes(expressao));
}

const comandos = {
  elogiar: {
    run: async (message, _args, ctx) => {
      const alvos = alvosDe(message);
      if (alvos.length !== 1) {
        throw new UserError(`Marque exatamente uma pessoa, poxa~! Ex.: \`${ctx.prefixo}elogiar @fulano\``);
      }
      await enviar(message, montarFrase(ctx, 'elogio', alvos[0]), [alvos[0]]);
      await apagarComando(message, ctx);
    },
  },

  xingar: {
    run: async (message, _args, ctx) => {
      const alvos = alvosDe(message);
      if (alvos.length !== 1) {
        throw new UserError(`Marque exatamente uma pessoa, tá bom~? Ex.: \`${ctx.prefixo}xingar @fulano\``);
      }
      const alvo = alvos[0];
      const reserva = ctx.cooldowns.reservar([
        { chave: `xingar:autor:${message.author.id}`, ms: 1 * MIN, rotulo: 'autor' },
        { chave: `xingar:alvo:${alvo}`, ms: 3 * MIN, rotulo: 'alvo' },
      ]);
      if (!reserva.ok) throw new UserError(avisoDeEspera(reserva, 'xingar'));
      try {
        await enviar(message, montarFrase(ctx, 'xingamento', alvo), [alvo]);
      } catch (e) {
        reserva.liberar();
        throw e;
      }
      await apagarComando(message, ctx);
    },
  },

  implicar: {
    run: async (message, args, ctx) => {
      const alvos = alvosDe(message);
      if (alvos.length !== 1) {
        throw new UserError(`Marque exatamente uma pessoa, nya~! Ex.: \`${ctx.prefixo}implicar @fulano\` ou \`${ctx.prefixo}implicar @fulano vem jogar\``);
      }
      const alvoId = alvos[0];
      const texto = removerMencoesDeUsuario(args).trim();
      if (texto.length > MAX_TEXTO_IMPLICAR) {
        throw new UserError(`A mensagem pode ter no máximo ${MAX_TEXTO_IMPLICAR} caracteres, tá bom~? (a sua tem ${texto.length}) (｡•́︿•̀｡)`);
      }

      const reserva = ctx.cooldowns.reservar([
        { chave: `implicar:autor:${message.author.id}`, ms: 1 * MIN, rotulo: 'autor' },
        { chave: `implicar:alvo:${alvoId}`, ms: 5 * MIN, rotulo: 'alvo' },
      ]);
      if (!reserva.ok) throw new UserError(avisoDeEspera(reserva, 'implicar'));

      const nome = neutralizarMencoes(message.member?.displayName ?? message.author.username);
      const conteudo = texto
        ? `Oii~! ${nome} mandou dizer que ${neutralizarMencoes(texto)} ✨`
        : `Oii~! ${nome} está te chamando, nya~! 🌸`;

      try {
        const usuario = message.mentions.users.get(alvoId);
        await usuario.send({ content: conteudo, allowedMentions: { parse: [] } });
      } catch (e) {
        reserva.liberar();
        ctx.log?.warn?.('DM de ~implicar falhou:', e?.code ?? e?.message);
        // Não repete o texto no canal.
        await responder(message, 'Aww, não consegui mandar a DM pra essa pessoa (as mensagens diretas dela devem estar fechadas)~ (｡•́︿•̀｡)');
        await apagarComando(message, ctx);
        return;
      }
      await responder(message, 'Prontinho~! Mandei a DM com carinho~ 💌✨');
      await apagarComando(message, ctx);
    },
  },
};

module.exports = { comandos, alvosDe, MAX_TEXTO_IMPLICAR };
