'use strict';

const crypto = require('node:crypto');
const { neutralizarMencoes, idsMencionados, removerMencoesDeUsuario, formatarDuracao } = require('../util/text');
const { responder, enviar, apagarComando } = require('../util/reply');
const { UserError } = require('../util/errors');
const { partesNoFuso } = require('../bomdia');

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

function calcularShipPct(id1, id2, diaStr) {
  const par = [String(id1), String(id2)].sort().join(':');
  const hash = crypto.createHash('sha256').update(`${diaStr}:${par}`).digest();
  return hash.readUInt16BE(0) % 101;
}

function barraShip(pct) {
  const cheios = Math.round(pct / 10);
  return '█'.repeat(cheios) + '░'.repeat(10 - cheios);
}

const comandos = {
  elogiar: {
    run: async (message, _args, ctx) => {
      const alvos = alvosDe(message);
      if (alvos.length !== 1) {
        throw new UserError(`Marque exatamente uma pessoa, poxa~! Ex.: \`${ctx.prefixo}elogiar @fulano\``);
      }
      await enviar(message, montarFrase(ctx, 'elogio', alvos[0]), [alvos[0]]);
      ctx.stats?.registrarUsuario?.(alvos[0], 'elogios');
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
        ctx.stats?.registrarUsuario?.(alvo, 'xingamentos');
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
      ctx.stats?.registrarUsuario?.(alvoId, 'implicadas');
      await responder(message, 'Prontinho~! Mandei a DM com carinho~ 💌✨');
      await apagarComando(message, ctx);
    },
  },

  ship: {
    run: (message, _args, ctx) => {
      const alvos = alvosDe(message);
      if (alvos.length < 1 || alvos.length > 2) {
        throw new UserError(`Marque 1 ou 2 pessoas, nya~! Ex.: \`${ctx.prefixo}ship @pessoa\` ou \`${ctx.prefixo}ship @p1 @p2\` 💘`);
      }
      const u1 = alvos.length === 1 ? message.author.id : alvos[0];
      const u2 = alvos.length === 1 ? alvos[0] : alvos[1];
      const { dia } = partesNoFuso(new Date(), ctx.config?.fuso || 'America/Sao_Paulo');
      const pct = calcularShipPct(u1, u2, dia);
      const secao = pct >= 95 ? 'perfeito' : pct >= 70 ? 'alto' : pct >= 30 ? 'medio' : 'baixo';

      let frase = '';
      if (ctx.bancos?.dados?.has?.('ship')) {
        frase = neutralizarMencoes(ctx.bancos.sortear(`ship.${secao}`, ctx.rnd))
          .replaceAll('@u1', () => `<@${u1}>`)
          .replaceAll('@u2', () => `<@${u2}>`);
      } else {
        frase = `<@${u1}> + <@${u2}> = ${pct}%!`;
      }

      const texto = `💘 **Ship do dia:** <@${u1}> × <@${u2}>\n\`[${barraShip(pct)}]\` **${pct}%**\n${frase}`;
      return responder(message, texto);
    },
  },

  placar: {
    run: (message, _args, ctx) => {
      if (!ctx.stats) throw new UserError('O placar ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      const r = ctx.stats.resumo();
      const fmtUsers = (lista, unidade) =>
        lista.slice(0, 3).map((x, i) => `${i + 1}. <@${x.userId}> — **${x.total}x** ${unidade}`).join('\n');
      const fmtSons = (lista) =>
        lista.slice(0, 5).map((x, i) => `${i + 1}. \`${ctx.prefixo}${x.nome}\` — **${x.total}x**`).join('\n');

      const blocos = [];
      if (r.elogios.length) blocos.push(`🌸 **Mais elogiados:**\n${fmtUsers(r.elogios, 'elogio(s)')}`);
      if (r.xingamentos.length) blocos.push(`💢 **Mais xingados:**\n${fmtUsers(r.xingamentos, 'xingamento(s)')}`);
      if (r.implicadas.length) blocos.push(`💌 **Mais implicados:**\n${fmtUsers(r.implicadas, 'DM(s)')}`);
      if (r.sons.length) blocos.push(`🎧 **Sons mais tocados:**\n${fmtSons(r.sons)}`);

      if (blocos.length === 0) {
        return responder(message, 'Ainda não tem nada registrado no placar, nya~ Usem `~elogiar`, `~xingar`, `~implicar` ou toquem uns sons primeiro! 📊');
      }
      return responder(message, ['📊 **Placar do Servidor, nya~:**', '', ...blocos].join('\n\n'));
    },
  },
};

comandos.stats = comandos.placar;

module.exports = { comandos, alvosDe, MAX_TEXTO_IMPLICAR, calcularShipPct };
