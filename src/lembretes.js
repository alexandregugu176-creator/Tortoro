'use strict';

const crypto = require('node:crypto');
const { gravarJson, lerJson } = require('./util/atomic');
const { neutralizarMencoes } = require('./util/text');
const { log: logPadrao } = require('./util/log');

const MAX_LEMBRETE_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_LEMBRETE_MS = 10 * 1000;
const MAX_LEMBRETES_POR_USUARIO = 10;

const UNIDADES_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/** Converte "10m", "1h30m", "45s", "2d" em milissegundos. Retorna null se inválido. */
function parseDuracaoLembrete(texto) {
  const limpo = String(texto || '').trim().toLowerCase();
  if (!limpo) return null;
  const regex = /(\d+)\s*([smhd])/g;
  let total = 0;
  let consumido = '';
  for (const m of limpo.matchAll(regex)) {
    total += Number(m[1]) * UNIDADES_MS[m[2]];
    consumido += m[0];
  }
  if (!consumido || consumido.replace(/\s+/g, '') !== limpo.replace(/\s+/g, '')) return null;
  if (!Number.isFinite(total) || total <= 0) return null;
  return total;
}

class Lembretes {
  constructor({ arquivo, client, agora = () => Date.now(), log = logPadrao, intervaloMs = 10_000 }) {
    this.arquivo = arquivo;
    this.client = client;
    this.agora = agora;
    this.log = log;
    this.intervaloMs = intervaloMs;
    this.timer = null;
    this.verificando = false;
  }

  lerTodos() {
    try {
      const lista = lerJson(this.arquivo, []);
      return Array.isArray(lista) ? lista : [];
    } catch (e) {
      this.log.error('lembretes.json corrompido; tratando como vazio.', e.message);
      return [];
    }
  }

  _salvar(lista) {
    gravarJson(this.arquivo, lista);
  }

  agendar({ userId, channelId, mensagem, duracaoMs }) {
    const atual = this.lerTodos();
    const doUsuario = atual.filter((l) => l.userId === userId);
    if (doUsuario.length >= MAX_LEMBRETES_POR_USUARIO) {
      return { ok: false, motivo: `Você já tem ${MAX_LEMBRETES_POR_USUARIO} lembretes pendentes, nya~! Espera algum vencer antes~` };
    }
    const now = this.agora();
    const item = {
      id: crypto.randomBytes(4).toString('hex'),
      userId,
      channelId,
      mensagem: String(mensagem).trim().slice(0, 500),
      criadoEm: new Date(now).toISOString(),
      disparaEm: now + duracaoMs,
    };
    atual.push(item);
    this._salvar(atual);
    return { ok: true, item };
  }

  remover(id) {
    const atual = this.lerTodos();
    const prox = atual.filter((l) => l.id !== id);
    if (prox.length === atual.length) return false;
    this._salvar(prox);
    return true;
  }

  async verificar() {
    if (this.verificando) return 0;
    const lista = this.lerTodos();
    if (lista.length === 0) return 0;

    const now = this.agora();
    const vencidos = lista.filter((l) => l.disparaEm <= now);
    if (vencidos.length === 0) return 0;

    this.verificando = true;
    const processados = new Set();
    try {
      for (const item of vencidos) {
        const conteudo = `⏰ **Lembrete, <@${item.userId}>~!** ${neutralizarMencoes(item.mensagem)} ✨`;
        let enviado = false;
        try {
          const canal = await this.client.channels.fetch(item.channelId).catch(() => null);
          if (canal?.isTextBased?.() && typeof canal.send === 'function') {
            await canal.send({ content: conteudo, allowedMentions: { parse: [], users: [item.userId] } });
            enviado = true;
          }
        } catch {
          /* tenta DM */
        }
        if (!enviado) {
          try {
            const user = await this.client.users.fetch(item.userId);
            await user.send({ content: conteudo, allowedMentions: { parse: [] } });
            enviado = true;
          } catch (e) {
            this.log.warn(`Não consegui entregar lembrete ${item.id} para ${item.userId}:`, e?.message);
          }
        }
        processados.add(item.id);
      }
      const restantes = this.lerTodos().filter((l) => !processados.has(l.id));
      this._salvar(restantes);
      return processados.size;
    } finally {
      this.verificando = false;
    }
  }

  iniciar() {
    this.verificar();
    this.timer = setInterval(() => this.verificar(), this.intervaloMs);
    this.timer.unref?.();
  }

  parar() {
    clearInterval(this.timer);
  }
}

module.exports = {
  Lembretes,
  parseDuracaoLembrete,
  MAX_LEMBRETE_MS,
  MIN_LEMBRETE_MS,
  MAX_LEMBRETES_POR_USUARIO,
};
