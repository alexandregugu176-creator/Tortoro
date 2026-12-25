'use strict';

const { gravarJson, lerJson } = require('../util/atomic');
const { log: logPadrao } = require('../util/log');

const COOLDOWN_ENTRADA_MS = 2 * 60 * 1000;

class SomEntradaStore {
  constructor({ arquivo, log = logPadrao }) {
    this.arquivo = arquivo;
    this.log = log;
  }

  lerTodos() {
    try {
      const dados = lerJson(this.arquivo, {});
      return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {};
    } catch (e) {
      this.log.error('meusom.json corrompido; tratando como vazio.', e.message);
      return {};
    }
  }

  obter(userId) {
    return this.lerTodos()[userId] || null;
  }

  definir(userId, nome) {
    const dados = this.lerTodos();
    dados[userId] = String(nome).toLowerCase();
    gravarJson(this.arquivo, dados);
  }

  remover(userId) {
    const dados = this.lerTodos();
    if (!Object.hasOwn(dados, userId)) return false;
    delete dados[userId];
    gravarJson(this.arquivo, dados);
    return true;
  }
}

/** Toca o som tema de um usuário quando ele entra em um canal de voz. */
async function tratarMudancaVoz(oldState, newState, ctx) {
  if (!ctx?.somEntrada || !ctx?.sons || !ctx?.voice) return false;
  if (ctx.settings?.get?.()?.maintenance) return false;
  if (ctx.settings?.get?.()?.geral?.somEntradaAtivo === false) return false;

  const member = newState?.member || oldState?.member;
  if (!member || member.user?.bot) return false;
  if (ctx.config?.guildId && newState?.guild?.id !== ctx.config.guildId) return false;

  const canalNovo = newState?.channel;
  const entrou = canalNovo && oldState?.channelId !== newState?.channelId;
  if (!entrou) return false;
  if (newState?.guild?.afkChannelId && canalNovo.id === newState.guild.afkChannelId) return false;

  const userId = member.id || member.user?.id;
  if (!userId) return false;

  const nome = ctx.somEntrada.obter(userId);
  if (!nome || !ctx.sons.tem(nome)) return false;
  if (ctx.voice.ocupado) return false;

  const reserva = ctx.cooldowns?.reservar?.([
    { chave: `entrada:${userId}`, ms: COOLDOWN_ENTRADA_MS, rotulo: 'usuario' },
  ]);
  if (reserva && !reserva.ok) return false;

  try {
    await ctx.voice.tocar({ guild: newState.guild, canalVoz: canalNovo, nome });
    ctx.stats?.registrarSom?.(nome);
    return true;
  } catch (e) {
    reserva?.liberar?.();
    ctx.log?.warn?.(`Som de entrada "${nome}" falhou para ${userId}:`, e?.message || e);
    return false;
  }
}

module.exports = { SomEntradaStore, tratarMudancaVoz, COOLDOWN_ENTRADA_MS };
