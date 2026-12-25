'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { sortear, neutralizarMencoes, idsMencionados, formatarDuracao } = require('../util/text');
const { responder, enviar, apagarComando } = require('../util/reply');
const { UserError } = require('../util/errors');
const { parseDDMM, diasAteAniversario } = require('../aniversario');
const { parseDuracaoLembrete, MIN_LEMBRETE_MS, MAX_LEMBRETE_MS } = require('../lembretes');

const KENNY_USER_ID = '1196628008572813424';

function ajuda(p) {
  return [
    'Oii~! Eu sou o **Totoro**, o guardião fofinho do servidor~ (｡◕‿◕｡) ✨ Aqui está o que eu sei fazer, nya~:',
    '',
    `**Diversão & Social:** \`${p}bomdia\`, \`${p}bdtest\`, \`${p}kenny\`, \`${p}musica\`, \`${p}ff\`, \`${p}letra\`, \`${p}escolhe pizza, sushi, hambúrguer\`, \`${p}chance <algo>\`, \`${p}ship @pessoa [@pessoa2]\`, \`${p}roleta\``,
    `**Interação & Placar:** \`${p}elogiar @pessoa\`, \`${p}xingar @pessoa\`, \`${p}implicar @pessoa [msg]\`, \`${p}placar\``,
    `**Aniversários & Lembretes:** \`${p}aniversario @pessoa dd/mm\`, \`${p}remaniversario @pessoa\`, \`${p}datas\`, \`${p}lembrete <tempo> <msg>\``,
    `**Soundboard:** \`${p}sons\`, \`${p}sominfo <nome>\`, \`${p}<nome>\` (ex.: \`${p}honk\`), \`${p}aleatorio\`, \`${p}meusom <nome|off>\`, \`${p}addsom <nome> [link] [ini-fim]\`, \`${p}remsom <nome>\`, \`${p}parar\`, \`${p}sair\``,
    '',
    'Se quiser conversar comigo, é só me marcar ou responder uma mensagem minha, nya~! ♡',
  ].join('\n');
}

function podeGerenciarAniversarios(message, ctx) {
  const cargo = ctx.config?.remsomRoleId;
  if (cargo && message.member?.roles?.cache?.has?.(cargo)) return true;
  if (message.member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)) return true;
  return false;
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
    run: (message, _args, ctx) => {
      const kennyId = ctx.settings?.get?.()?.geral?.kennyUserId || ctx.config?.kennyUserId || KENNY_USER_ID;
      if (message.author.id !== kennyId) {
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

  remaniversario: {
    run: async (message, _args, ctx) => {
      if (!ctx.aniversarios) throw new UserError('O sistema de aniversários ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      if (!podeGerenciarAniversarios(message, ctx)) {
        throw new UserError('Só quem tem o cargo autorizado (ou gerencia o servidor) pode remover aniversários, tá bom~? (´• ω •`)');
      }
      const alvos = idsMencionados(message.content).filter((id) => message.mentions?.users?.has(id));
      if (alvos.length !== 1) {
        throw new UserError(`Marque exatamente uma pessoa, nya~! Ex.: \`${ctx.prefixo}remaniversario @pessoa\``);
      }
      if (!ctx.aniversarios.consultar(alvos[0])) {
        throw new UserError('Essa pessoa nem tem aniversário salvo aqui, nya~ (・_・;)');
      }
      ctx.aniversarios.remover(alvos[0]);
      return responder(message, `Prontinho~! Removi o aniversário de <@${alvos[0]}>~ 🎂`);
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
      let menorFalta = Infinity;
      let proximos = [];
      const linhas = entradas.map(([userId, { dia, mes }]) => {
        const d = String(dia).padStart(2, '0');
        const m = String(mes).padStart(2, '0');
        const falta = diasAteAniversario(dia, mes);
        if (falta < menorFalta) {
          menorFalta = falta;
          proximos = [`<@${userId}> (${d}/${m})`];
        } else if (falta === menorFalta) {
          proximos.push(`<@${userId}> (${d}/${m})`);
        }
        return `• \`${d}/${m}\` – <@${userId}>`;
      });
      const textoFalta =
        menorFalta === 0 ? 'é **HOJE**!! 🎉' : menorFalta === 1 ? 'é **amanhã**! ✨' : `falta(m) **${menorFalta} dia(s)**`;
      linhas.push('', `🎈 **Próximo aniversário:** ${proximos.join(', ')} — ${textoFalta}`);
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

  chance: {
    run: (message, args, ctx) => {
      const tema = neutralizarMencoes(args.trim());
      if (!tema) {
        throw new UserError(`Pergunte de alguma coisa, nya~! Ex.: \`${ctx.prefixo}chance de chover hoje\``);
      }
      const pct = Math.floor(ctx.rnd() * 101);
      const carinha = pct >= 90 ? '🎉✨' : pct >= 60 ? '(｡◕‿◕｡)' : pct >= 30 ? '(´• ω •`)' : '(・_・;)';
      return responder(message, `A chance de **${tema}** é de **${pct}%**~ ${carinha}`);
    },
  },

  roleta: {
    run: (message, _args, ctx) => {
      const canalVoz = message.member?.voice?.channel;
      if (!canalVoz) {
        throw new UserError('Entre em um canal de voz primeiro pra eu sortear alguém da call, nya~ 🎲');
      }
      const membros = [...(canalVoz.members?.values?.() || [])].filter((m) => !m.user?.bot);
      if (membros.length === 0) {
        throw new UserError('Não encontrei ninguém humano na sua call pra sortear, nya~ (・_・;)');
      }
      const escolhido = sortear(membros, ctx.rnd);
      const id = escolhido.id || escolhido.user?.id;
      return responder(message, `🎲 A roleta do Totoro parou em: <@${id}>~! ✨`, [id]);
    },
  },

  lembrete: {
    run: (message, args, ctx) => {
      if (!ctx.lembretes) throw new UserError('O sistema de lembretes ainda não tá prontinho, nya~ (｡•́︿•̀｡)');
      const m = args.trim().match(/^(\S+)\s+([\s\S]+)$/);
      if (!m) {
        throw new UserError(`Use assim, nya~: \`${ctx.prefixo}lembrete <tempo> <mensagem>\` (ex.: \`${ctx.prefixo}lembrete 15m olhar o forno\`) ⏰`);
      }
      const duracaoMs = parseDuracaoLembrete(m[1]);
      if (!duracaoMs) {
        throw new UserError('Tempo inválido, nya~ Use formatos como `30s`, `15m`, `2h`, `1d` ou `1h30m` ⏰');
      }
      if (duracaoMs < MIN_LEMBRETE_MS) {
        throw new UserError('O tempo mínimo de lembrete é `10s`, tá bom~? ⏰');
      }
      if (duracaoMs > MAX_LEMBRETE_MS) {
        throw new UserError('Posso lembrar por no máximo `30d` (30 dias), nya~ ⏰');
      }
      const res = ctx.lembretes.agendar({
        userId: message.author.id,
        channelId: message.channelId,
        mensagem: m[2],
        duracaoMs,
      });
      if (!res.ok) throw new UserError(res.motivo);
      return responder(message, `Anotadinho~! Vou te lembrar em **${formatarDuracao(duracaoMs)}**: "${neutralizarMencoes(res.item.mensagem)}" ⏰✨`);
    },
  },
};

comandos.sortearcall = comandos.roleta;

module.exports = { comandos, ajuda, KENNY_USER_ID };
