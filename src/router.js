'use strict';

const { comandos } = require('./commands');
const { responderMencao } = require('./mencoes');
const { UserError } = require('./util/errors');
const { responder, apagarComando } = require('./util/reply');

/** Separa "~Comando resto da mensagem" em { nome, args }. Comandos não diferenciam maiúsculas. */
function lerComando(conteudo, prefixo) {
  if (!conteudo.startsWith(prefixo)) return null;
  const m = conteudo.slice(prefixo.length).match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  return { nome: m[1].toLowerCase(), args: (m[2] ?? '').trim() };
}

async function tocarSom(message, nome, ctx) {
  const canalVoz = message.member?.voice?.channel;
  if (!canalVoz) throw new UserError('Entre em um canal de voz primeiro e peça de novo, nya~ 🎧✨');
  await ctx.voice.tocar({ guild: message.guild, canalVoz, nome, canalTexto: message.channel });
  ctx.stats?.registrarSom?.(nome);
  if (ctx.settings?.get?.()?.geral?.apagarComandosSom) {
    await apagarComando(message, ctx);
  }
}

async function tratar(message, ctx) {
  if (message.author?.bot || message.webhookId || message.system) return;
  if (!message.guild) return;
  if (ctx.config.guildId && message.guild.id !== ctx.config.guildId) return;
  if (ctx.settings?.get?.()?.maintenance) return;

  const cmd = lerComando(message.content ?? '', ctx.prefixo);
  try {
    if (cmd) {
      if (Object.hasOwn(comandos, cmd.nome)) {
        await comandos[cmd.nome].run(message, cmd.args, ctx);
      } else if (ctx.sons.tem(cmd.nome)) {
        await tocarSom(message, cmd.nome, ctx);
      }
      return;
    }
    await responderMencao(message, ctx);
  } catch (e) {
    if (e instanceof UserError) {
      await responder(message, e.message).catch((err) => ctx.log.warn('Não consegui responder o aviso:', err?.message));
      return;
    }
    ctx.log.error(`Erro ao tratar "${(message.content ?? '').slice(0, 40)}":`, e);
    await responder(message, 'Aww, deu algum probleminha aqui~ Tenta de novo daqui a pouquinho, tá bom? (｡•́︿•̀｡)').catch(() => {});
  }
}

module.exports = { tratar, lerComando };
