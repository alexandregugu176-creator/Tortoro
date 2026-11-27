'use strict';

const { sortear, neutralizarMencoes } = require('../util/text');
const { responder, enviar } = require('../util/reply');
const { UserError } = require('../util/errors');

function ajuda(p) {
  return [
    'Oi! Eu sou o **Totoro**, o bot do servidor. Aqui está o que eu sei fazer:',
    '',
    `\`${p}bomdia\` – te dou bom dia. Ex.: \`${p}bomdia\``,
    `\`${p}kenny\` – bom dia pro menino do Bom Dia`,
    `\`${p}musica\` – sorteio um estilo pra você ouvir hoje`,
    `\`${p}ff\` – um fun fact aleatório`,
    `\`${p}letra\` – um trecho de música`,
    `\`${p}escolhe <opção>, <opção>, ...\` – escolho por você. Ex.: \`${p}escolhe pizza, sushi, hambúrguer\``,
    `\`${p}elogiar @pessoa\` – elogio alguém no canal`,
    `\`${p}xingar @pessoa\` – xingo alguém no canal`,
    `\`${p}implicar @pessoa [mensagem]\` – mando uma DM. Ex.: \`${p}implicar @fulano vem jogar\``,
    `\`${p}addsom <nome> [link]\` – adiciono um som (link direto, anexo, ou respondendo uma mensagem com anexo)`,
    `\`${p}remsom <nome>\` – removo um som (só quem tem o cargo)`,
    `\`${p}<nome do som>\` – toco um som na sua call. Ex.: \`${p}honk\``,
    `\`${p}sair\` – saio da call`,
    '',
    `Use \`${p}sons\` pra ver o soundboard. Se quiser conversar, é só me marcar.`,
  ].join('\n');
}

const comandos = {
  help: {
    run: (message, _args, ctx) => responder(message, ajuda(ctx.prefixo)),
  },

  bomdia: {
    run: (message) => enviar(message, `Bom dia, <@${message.author.id}>!`, [message.author.id]),
  },

  kenny: {
    run: (message) => responder(message, 'Bom dia, menino do Bom Dia!'),
  },

  musica: {
    run: (message, _args, ctx) => {
      const estilo = sortear(ctx.bancos.get('estilos_musicais'), ctx.rnd);
      return responder(message, `vc deveria ouvir ${neutralizarMencoes(estilo)} hoje!`);
    },
  },

  ff: {
    run: (message, _args, ctx) => responder(message, neutralizarMencoes(sortear(ctx.bancos.get('fun_facts'), ctx.rnd))),
  },

  letra: {
    run: (message, _args, ctx) => responder(message, neutralizarMencoes(sortear(ctx.bancos.get('musicas'), ctx.rnd))),
  },

  escolhe: {
    run: (message, args, ctx) => {
      const opcoes = args
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (opcoes.length < 2) {
        throw new UserError(`Me dê pelo menos duas opções separadas por vírgula. Ex.: \`${ctx.prefixo}escolhe pizza, sushi, hambúrguer\``);
      }
      const escolhida = neutralizarMencoes(sortear(opcoes, ctx.rnd));
      return responder(message, `Eu escolho: **${escolhida}**`);
    },
  },
};

module.exports = { comandos, ajuda };
