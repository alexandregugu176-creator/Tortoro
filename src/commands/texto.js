'use strict';

const { sortear, neutralizarMencoes, idsMencionados } = require('../util/text');
const { responder, enviar, apagarComando } = require('../util/reply');
const { UserError } = require('../util/errors');
const { parseDDMM } = require('../aniversario');

const KENNY_USER_ID = '1196628008572813424';

function ajuda(p) {
  return [
    'Oii~! Eu sou o **Totoro**, o guardião fofinho do servidor~ (｡◕‿◕｡) ✨ Aqui está tudo que eu sei fazer, nya~:',
    '',
    `\`${p}bomdia\` – te dou um bom dia bem fofinho~ Ex.: \`${p}bomdia\``,
    `\`${p}bdtest\` – mando o bom dia das 6h na hora pra testar~ 🌸`,
    `\`${p}kenny\` – bom dia especial pro menino do Bom Dia~`,
    `\`${p}musica\` – sorteio um estilo musical pra vc ouvir hoje~ ♪`,
    `\`${p}ff\` – um fun fact aleatório bem legalzinho~`,
    `\`${p}letra\` – um trechinho de música pra você~`,
    `\`${p}escolhe <opção>, <opção>, ...\` – escolho por vc! Ex.: \`${p}escolhe pizza, sushi, hambúrguer\``,
    `\`${p}elogiar @pessoa\` – mando um elogio fofo no canal~`,
    `\`${p}xingar @pessoa\` – xingo alguém no canal (bem leviano, tá?)`,
    `\`${p}implicar @pessoa [mensagem]\` – mando uma DM secreta~ Ex.: \`${p}implicar @fulano vem jogar\``,
    `\`${p}aniversario @pessoa dd/mm\` – registro o aniversário de alguém~ 🎂`,
    `\`${p}datas\` – mostro todas as datas de aniversário salvas~ 📅`,
    `\`${p}addsom <nome> [link]\` – adiciono um som novo (link direto, anexo, ou respondendo uma mensagem com anexo)~`,
    `\`${p}remsom <nome>\` – removo um som (só quem tem o cargo, tá bom?)`,
    `\`${p}<nome do som>\` – toco um som na sua call~ Ex.: \`${p}honk\``,
    `\`${p}sair\` – saio da call dando tchauzinho~`,
    '',
    `Use \`${p}sons\` pra ver o soundboard~ Se quiser conversar comigo, é só me marcar, nya~! ♡`,
  ].join('\n');
}

const comandos = {
  help: {
    run: (message, _args, ctx) => responder(message, ajuda(ctx.prefixo)),
  },

  bomdia: {
    run: (message) => enviar(message, `Bom diaa, <@${message.author.id}>~! Espero que seu dia seja bem lindinho~ 🌸✨`, [message.author.id]),
  },

  bdtest: {
    run: async (message, _args, ctx) => {
      if (!ctx.bomdia) throw new UserError('O bom dia automático ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      await ctx.bomdia.enviarTeste();
      if (message.channelId !== ctx.config.bomdiaChannelId) {
        await responder(message, `Prontinho~! Mandei o bom dia de teste lá no <#${ctx.config.bomdiaChannelId}>~ ✨🌸`);
      }
      await apagarComando(message, ctx);
    },
  },

  kenny: {
    run: (message) => {
      if (message.author.id !== KENNY_USER_ID) {
        return responder(message, 'Você não é o menino do bom dia, baka!');
      }
      return responder(message, 'Bom diaa, menino do Bom Dia~! (｡•̀ᴗ-)✧🌸');
    },
  },

  aniversario: {
    run: async (message, args, ctx) => {
      if (!ctx.aniversarios) throw new UserError('O sistema de aniversários ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      const alvos = idsMencionados(message.content).filter((id) => message.mentions?.users?.has(id));
      const partes = args.replace(/<@!?\d{15,25}>/g, '').trim();
      if (alvos.length !== 1 || !partes) {
        throw new UserError(`Use assim, nya~: \`${ctx.prefixo}aniversario @pessoa dd/mm\` 🎂`);
      }
      const data = parseDDMM(partes);
      if (!data) {
        throw new UserError('Essa data não parece válida, nya~ Use o formato dd/mm (ex.: 25/12) 🎂');
      }
      ctx.aniversarios.registrar(alvos[0], data.dia, data.mes);
      const diaStr = String(data.dia).padStart(2, '0');
      const mesStr = String(data.mes).padStart(2, '0');
      return responder(message, `Prontinho~! Registrei o aniversário de <@${alvos[0]}> em ${diaStr}/${mesStr}~ 🎂✨`, [alvos[0]]);
    },
  },

  datas: {
    run: (message, _args, ctx) => {
      if (!ctx.aniversarios) throw new UserError('O sistema de aniversários ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      const todos = ctx.aniversarios.lerTodos();
      const entradas = Object.entries(todos).sort(([, a], [, b]) => a.mes - b.mes || a.dia - b.dia);
      if (entradas.length === 0) {
        return responder(message, `Ainda não tenho nenhum aniversário salvo, nya~ Use \`${ctx.prefixo}aniversario @pessoa dd/mm\` para registrar! 🎂`);
      }
      const linhas = entradas.map(([userId, { dia, mes }]) => {
        const d = String(dia).padStart(2, '0');
        const m = String(mes).padStart(2, '0');
        return `• \`${d}/${m}\` – <@${userId}>`;
      });
      return responder(message, ['📅 **Aniversários salvos, nya~:**', ...linhas].join('\n'));
    },
  },

  musica: {
    run: (message, _args, ctx) => {
      const estilo = ctx.bancos.sortear('estilos_musicais', ctx.rnd);
      return responder(message, `Acho que vc deveria ouvir **${neutralizarMencoes(estilo)}** hoje, nya~ ♪(´▽｀)`);
    },
  },

  ff: {
    run: (message, _args, ctx) => responder(message, neutralizarMencoes(ctx.bancos.sortear('fun_facts', ctx.rnd))),
  },

  letra: {
    run: (message, _args, ctx) => responder(message, neutralizarMencoes(ctx.bancos.sortear('musicas', ctx.rnd))),
  },

  escolhe: {
    run: (message, args, ctx) => {
      const opcoes = args
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean);
      if (opcoes.length < 2) {
        throw new UserError(`Me dê pelo menos duas opções separadas por vírgula, tá bom~? Ex.: \`${ctx.prefixo}escolhe pizza, sushi, hambúrguer\``);
      }
      const escolhida = neutralizarMencoes(sortear(opcoes, ctx.rnd));
      return responder(message, `Eto... eu escolho: **${escolhida}**~! ✨`);
    },
  },
};

module.exports = { comandos, ajuda, KENNY_USER_ID };
