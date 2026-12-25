'use strict';

const { gravarJson, lerJson } = require('./util/atomic');
const { sortearSemRepetir, neutralizarMencoes, truncar } = require('./util/text');
const { log: logPadrao } = require('./util/log');

const CARGO_BOMDIA_ID = '1289356378430902395';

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

/** Sorteia sem repetir as últimas mensagens enviadas (aceita string única ou lista). */
function escolherMensagem(banco, ultimas = [], rnd = Math.random) {
  const bloqueadas = Array.isArray(ultimas) ? ultimas : ultimas ? [ultimas] : [];
  return sortearSemRepetir(banco, bloqueadas.slice(-2), rnd);
}

class BomDiaAutomatico {
  constructor({ client, bancos, config, aniversarios = null, settings = null, agora = () => new Date(), rnd = Math.random, log = logPadrao, intervaloMs = 30_000, esperaAposFalhaMs = 60_000 }) {
    this.client = client;
    this.bancos = bancos;
    this.config = config;
    this.aniversarios = aniversarios;
    this.settings = settings;
    this.agora = agora;
    this.rnd = rnd;
    this.log = log;
    this.intervaloMs = intervaloMs;
    this.esperaAposFalhaMs = esperaAposFalhaMs;
    this.enviando = false;
    this.proximaTentativa = 0;
    this.timer = null;
  }

  _cargoBomDiaId() {
    return this.settings?.get?.()?.geral?.cargoBomDiaId || this.config?.bomdiaRoleId || CARGO_BOMDIA_ID;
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

  async enviarMensagem({ atualizarDia = true, dia = null } = {}) {
    const estado = this.lerEstado();
    const ultimas = Array.isArray(estado.ultimasMensagens)
      ? estado.ultimasMensagens
      : estado.ultimaMensagem
        ? [estado.ultimaMensagem]
        : [];
    const mensagem = escolherMensagem(this.bancos.get('bomdia'), ultimas, this.rnd);
    const canal = await this.client.channels.fetch(this.config.bomdiaChannelId);
    if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
      throw new Error('O canal configurado em BOMDIA_CHANNEL_ID não é um canal de texto onde eu possa enviar.');
    }
    const cargoId = this._cargoBomDiaId();
    const conteudo = truncar(`<@&${cargoId}>\n${neutralizarMencoes(mensagem)}`);
    await canal.send({ content: conteudo, allowedMentions: { parse: [], roles: [cargoId] } });
    // O estado só é gravado depois do envio: se o envio falhar, tenta de novo.
    const novasUltimas = [...ultimas, mensagem].slice(-2);
    const novoEstado = { ...estado, ultimaMensagem: mensagem, ultimasMensagens: novasUltimas };
    if (atualizarDia && dia) novoEstado.ultimoDia = dia;
    gravarJson(this.config.caminhos.estado, novoEstado);
    return mensagem;
  }

  async enviarTeste() {
    const mensagem = await this.enviarMensagem({ atualizarDia: false });
    this.log.info('Bom dia de teste (~bdtest) enviado.');
    return mensagem;
  }

  async verificar() {
    if (this.enviando) return false;
    const agora = this.agora();
    if (agora.getTime() < this.proximaTentativa) return false;

    const partes = partesNoFuso(agora, this.config.fuso);

    // Verifica aniversários independentemente do bom dia
    if (this.aniversarios && partes.hora >= this.config.horaBomDia) {
      try {
        await this.aniversarios.verificarEEnviar(partes.dia, Number(partes.dia.slice(8)), Number(partes.dia.slice(5, 7)), partes.hora);
      } catch (e) {
        this.log.error('Erro ao verificar aniversários:', e);
      }
    }

    const estado = this.lerEstado();
    if (!devoEnviar(partes, estado, this.config.horaBomDia)) return false;

    this.enviando = true;
    try {
      await this.enviarMensagem({ atualizarDia: true, dia: partes.dia });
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
