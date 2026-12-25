'use strict';

const { UserError } = require('../util/errors');
const { responder } = require('../util/reply');
const { sortearSemRepetir } = require('../util/text');
const { LIMITES } = require('../config');
const { parseTrecho } = require('../sounds/media');

const PADRAO_RECORTE = /^\d+(?::\d{1,2}){0,2}(?:\.\d+)?-\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/;

/** Descobre de onde vem o áudio: link no comando > anexo da própria mensagem > anexo da mensagem respondida. */
async function resolverOrigem(message, linkTexto) {
  if (linkTexto) {
    const limpo = linkTexto.replace(/^<|>$/g, '');
    return { url: limpo };
  }
  const proprio = message.attachments?.first?.();
  if (proprio) return { url: proprio.url, tamanho: proprio.size };

  if (message.reference?.messageId) {
    let respondida;
    try {
      respondida = await message.fetchReference();
    } catch {
      throw new UserError('Não consegui ler a mensagem que você respondeu~ Confira se tenho permissão de ler o histórico, tá bom? (｡•́︿•̀｡)');
    }
    const anexo = respondida.attachments?.first?.();
    if (anexo) return { url: anexo.url, tamanho: anexo.size };
    throw new UserError('A mensagem que você respondeu não tem anexo, poxa~ (・_・;)');
  }
  return null;
}

const ultimosAleatorios = [];

const comandos = {
  addsom: {
    run: async (message, args, ctx) => {
      const partes = args.split(/\s+/).filter(Boolean);
      const [nome, arg1, arg2, ...resto] = partes;
      const uso = `Uso: \`${ctx.prefixo}addsom <nome> [link] [inicio-fim]\`~ Sem link, mande o áudio/vídeo como anexo ou responda a uma mensagem com anexo, tá bom? ✨`;
      if (!nome || resto.length) throw new UserError(uso);

      let link = null;
      let trechoTxt = null;
      if (arg1 && arg2) {
        if (!PADRAO_RECORTE.test(arg2)) throw new UserError(uso);
        link = arg1;
        trechoTxt = arg2;
      } else if (arg1) {
        if (PADRAO_RECORTE.test(arg1)) trechoTxt = arg1;
        else link = arg1;
      }

      const recorte = trechoTxt ? parseTrecho(trechoTxt) : { inicio: null, fim: null };

      // Valida nome, duplicidade e limite antes de baixar qualquer coisa.
      const nomeFinal = ctx.sons.validarNome(nome);
      ctx.sons.verificarDisponibilidade(nomeFinal);

      const origem = await resolverOrigem(message, link);
      if (!origem) throw new UserError(uso);
      if (origem.tamanho && origem.tamanho > LIMITES.MAX_SOM_BYTES) {
        throw new UserError('O arquivo passa do limite de 10 MB, nya~ (｡•́︿•̀｡)');
      }

      const r = await ctx.sons.adicionar({
        nome: nomeFinal,
        url: origem.url,
        autorId: message.author.id,
        inicio: recorte.inicio,
        fim: recorte.fim,
      });
      await responder(message, `Yay~! Som \`${r.nome}\` adicionado (${r.duracao.toFixed(1)}s)! Toque com \`${ctx.prefixo}${r.nome}\` ♪✨`);
    },
  },

  remsom: {
    run: async (message, args, ctx) => {
      const cargo = ctx.config.remsomRoleId;
      if (!cargo || !message.member?.roles?.cache?.has(cargo)) {
        throw new UserError('Só quem tem o cargo autorizado pode remover sons, tá bom~? (´• ω •`)');
      }
      const nome = args.split(/\s+/).filter(Boolean)[0];
      if (!nome) throw new UserError(`Uso: \`${ctx.prefixo}remsom <nome>\`~`);
      if (ctx.voice.tocandoAgora && ctx.voice.tocandoAgora === nome.toLowerCase()) {
        throw new UserError('Esse som está tocando agora, nya~! Tente remover quando ele acabar~ ♪');
      }
      const removido = await ctx.sons.remover(nome);
      await responder(message, `Prontinho~! Som \`${removido}\` removido~ ✨`);
    },
  },

  sons: {
    run: async (message, _args, ctx) => {
      const lista = ctx.sons.lista();
      if (!lista.length) {
        return responder(message, `Ainda não tem nenhum som por aqui, nya~ Adicione com \`${ctx.prefixo}addsom <nome> [link]\`~ ♪`);
      }
      const max = typeof ctx.sons.maxSons === 'function' ? ctx.sons.maxSons() : LIMITES.MAX_SONS;
      const linhas = lista.map((n) => `\`${ctx.prefixo}${n}\``).join('  ');
      return responder(message, `**Sons (${lista.length}/${max})~ ♪:**\n${linhas}`);
    },
  },

  sominfo: {
    run: async (message, args, ctx) => {
      const nome = args.split(/\s+/).filter(Boolean)[0]?.toLowerCase();
      if (!nome) throw new UserError(`Uso: \`${ctx.prefixo}sominfo <nome>\`~`);
      const info = ctx.sons.obter?.(nome);
      if (!info) throw new UserError(`Não encontrei o som \`${nome}\`, nya~ (・_・;)`);
      const plays = ctx.stats?.playsDeSom?.(nome) ?? 0;
      const autor = info.autorId && /^\d{15,25}$/.test(info.autorId)
        ? `<@${info.autorId}>`
        : info.autorId === 'admin-dashboard'
          ? 'Dashboard'
          : 'Desconhecido';
      const data = info.adicionadoEm ? info.adicionadoEm.slice(0, 10) : '—';
      return responder(
        message,
        `🎵 **Som \`${ctx.prefixo}${nome}\`**\n• Duração: **${Number(info.duracao || 0).toFixed(1)}s**\n• Reproduções: **${plays}x**\n• Adicionado por: ${autor} (${data})`,
      );
    },
  },

  aleatorio: {
    run: async (message, _args, ctx) => {
      const canalVoz = message.member?.voice?.channel;
      if (!canalVoz) throw new UserError('Entre em um canal de voz primeiro e peça de novo, nya~ 🎧✨');
      const lista = ctx.sons.lista?.() || [];
      if (!lista.length) throw new UserError('Ainda não tem nenhum som no soundboard, nya~ (・_・;)');
      const nome = sortearSemRepetir(lista, ultimosAleatorios.slice(-2), ctx.rnd);
      ultimosAleatorios.push(nome);
      if (ultimosAleatorios.length > 5) ultimosAleatorios.shift();
      await ctx.voice.tocar({ guild: message.guild, canalVoz, nome, canalTexto: message.channel });
      ctx.stats?.registrarSom?.(nome);
      if (ctx.settings?.get?.()?.geral?.apagarComandosSom) {
        const { apagarComando } = require('../util/reply');
        await apagarComando(message, ctx);
      }
    },
  },

  meusom: {
    run: async (message, args, ctx) => {
      if (!ctx.somEntrada) throw new UserError('O sistema de som de entrada ainda não tá prontinho, nya~');
      const arg = args.split(/\s+/).filter(Boolean)[0]?.toLowerCase();
      if (!arg) {
        const atual = ctx.somEntrada.obter(message.author.id);
        return responder(
          message,
          atual
            ? `Seu som de entrada na call é \`${ctx.prefixo}${atual}\`~ Use \`${ctx.prefixo}meusom off\` para desligar! 🎧`
            : `Você ainda não tem um som de entrada~ Use \`${ctx.prefixo}meusom <nome>\`! 🎧`,
        );
      }
      if (arg === 'off' || arg === 'remover' || arg === 'nenhum') {
        const havia = ctx.somEntrada.remover(message.author.id);
        return responder(
          message,
          havia ? 'Prontinho~! Removi seu som de entrada da call~ 🎧' : 'Você já estava sem som de entrada, nya~',
        );
      }
      if (!ctx.sons.tem(arg)) {
        throw new UserError(`Não encontrei o som \`${arg}\`, nya~ Confira a lista com \`${ctx.prefixo}sons\``);
      }
      ctx.somEntrada.definir(message.author.id, arg);
      return responder(message, `Yay~! Agora quando você entrar na call, vou tocar \`${ctx.prefixo}${arg}\`~! 🎧✨`);
    },
  },

  parar: {
    run: async (message, _args, ctx) => {
      if (!ctx.voice.estaNaCall()) throw new UserError('Não estou em nenhuma call agora, nya~ (・_・;)');
      const canalDoAutor = message.member?.voice?.channelId;
      if (!canalDoAutor || canalDoAutor !== ctx.voice.canalDeVozId()) {
        throw new UserError('Só quem está na call comigo pode parar o som, tá bom~? (｡•̀ᴗ-)✧');
      }
      const parou = ctx.voice.pararSom?.();
      if (!parou) throw new UserError('Não tem nenhum som tocando agora, nya~');
      await responder(message, 'Parei o som atual, nya~! Continuo na call se quiser pedir outro~ ⏹️');
    },
  },

  sair: {
    run: async (message, _args, ctx) => {
      if (!ctx.voice.estaNaCall()) throw new UserError('Não estou em nenhuma call agora, nya~ (・_・;)');
      const canalDoAutor = message.member?.voice?.channelId;
      if (!canalDoAutor || canalDoAutor !== ctx.voice.canalDeVozId()) {
        throw new UserError('Só quem está na call comigo pode me mandar sair, tá bom~? (｡•̀ᴗ-)✧');
      }
      ctx.voice.sair();
      await responder(message, 'Saindo da call, tchauzinho~! (´• ω •`)ﾉ🌸');
    },
  },
};

comandos.som = comandos.aleatorio;

module.exports = { comandos, resolverOrigem };
