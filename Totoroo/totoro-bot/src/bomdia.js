'use strict';

const { gravarJson, lerJson } = require('./util/atomic');
const { sortear, neutralizarMencoes } = require('./util/text');
const { log: logPadrao } = require('./util/log');

/** Data (AAAA-MM-DD) e hora no fuso informado, independente do fuso do servidor. */
function partesNoFuso(data, fuso) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(fmt.formatToParts(data).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour), minuto: Number(p.minute) };
}

/** Já passou das 6h e o bom dia de hoje ainda não saiu? (cobre também o bot que voltou atrasado) */
function devoEnviar(partes, estado, horaAlvo) {
  return partes.hora >= horaAlvo && estado.ultimoDia !== partes.dia;
}

/** Sorteia sem repetir a última mensagem enviada (se ela ainda existir no banco). */
function escolherMensagem(banco, ultima, rnd = Math.random) {
  const candidatas = banco.filter((m) => m !== ultima);
  return sortear(candidatas.length ? candidatas : banco, rnd);
}

class BomDiaAutomatico {
  constructor({ client, bancos, config, agora = () => new Date(), rnd = Math.random, log = logPadrao, intervaloMs = 30_000, esperaAposFalhaMs = 60_000 }) {
    this.client = client;
    this.bancos = bancos;
    this.config = config;
    this.agora = agora;
    this.rnd = rnd;
    this.log = log;
    this.intervaloMs = intervaloMs;
    this.esperaAposFalhaMs = esperaAposFalhaMs;
    this.enviando = false;
    this.proximaTentativa = 0;
    this.timer = null;
  }

  lerEstado() {
    try {
      const e = lerJson(this.config.caminhos.estado, {});
      return e && typeof e === 'object' ? e : {};
    } catch (e) {
      this.log.error('estado.json corrompido; tratando como vazio.', e.message);
      return {};
    }
  }

  async verificar() {
    if (this.enviando) return false;
    const agora = this.agora();
    if (agora.getTime() < this.proximaTentativa) return false;

    const partes = partesNoFuso(agora, this.config.fuso);
    const estado = this.lerEstado();
    if (!devoEnviar(partes, estado, this.config.horaBomDia)) return false;

    this.enviando = true;
    try {
      const mensagem = escolherMensagem(this.bancos.get('bomdia'), estado.ultimaMensagem, this.rnd);
      const canal = await this.client.channels.fetch(this.config.bomdiaChannelId);
      if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
        throw new Error('O canal configurado em BOMDIA_CHANNEL_ID não é um canal de texto onde eu possa enviar.');
      }
      await canal.send({ content: neutralizarMencoes(mensagem), allowedMentions: { parse: [] } });
      // O estado só é gravado depois do envio: se o envio falhar, tenta de novo.
      gravarJson(this.config.caminhos.estado, { ultimoDia: partes.dia, ultimaMensagem: mensagem });
      this.log.info(`Bom dia automático enviado (${partes.dia}).`);
      return true;
    } catch (e) {
      this.proximaTentativa = agora.getTime() + this.esperaAposFalhaMs;
      this.log.error('Falha ao enviar o bom dia automático; tento de novo em instantes.', e);
      return false;
    } finally {
      this.enviando = false;
    }
  }

  iniciar() {
    this.verificar();
    this.timer = setInterval(() => this.verificar(), this.intervaloMs);
  }

  parar() {
    clearInterval(this.timer);
  }
}

module.exports = { BomDiaAutomatico, partesNoFuso, devoEnviar, escolherMensagem };
