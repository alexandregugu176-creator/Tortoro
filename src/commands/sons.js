'use strict';

const { UserError } = require('../util/errors');
const { responder } = require('../util/reply');
const { LIMITES } = require('../config');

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

const comandos = {
  addsom: {
    run: async (message, args, ctx) => {
      const [nome, link, ...resto] = args.split(/\s+/).filter(Boolean);
      const uso = `Uso: \`${ctx.prefixo}addsom <nome> [link]\`~ Aceito links diretos, TikTok e YouTube Shorts. Sem link, mande o áudio/vídeo como anexo na mesma mensagem, ou responda a uma mensagem com anexo, tá bom? ✨`;
      if (!nome || resto.length) throw new UserError(uso);

      // Valida nome, duplicidade e limite antes de baixar qualquer coisa.
      const nomeFinal = ctx.sons.validarNome(nome);
      ctx.sons.verificarDisponibilidade(nomeFinal);

      const origem = await resolverOrigem(message, link);
      if (!origem) throw new UserError(uso);
      if (origem.tamanho && origem.tamanho > LIMITES.MAX_SOM_BYTES) {
        throw new UserError('O arquivo passa do limite de 10 MB, nya~ (｡•́︿•̀｡)');
      }

      const r = await ctx.sons.adicionar({ nome: nomeFinal, url: origem.url, autorId: message.author.id });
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
      const linhas = lista.map((n) => `\`${ctx.prefixo}${n}\``).join('  ');
      return responder(message, `**Sons (${lista.length}/${LIMITES.MAX_SONS})~ ♪:**\n${linhas}`);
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

module.exports = { comandos, resolverOrigem };
