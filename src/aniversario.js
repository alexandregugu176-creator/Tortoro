'use strict';

const path = require('node:path');
const { gravarJson, lerJson } = require('./util/atomic');
const { neutralizarMencoes } = require('./util/text');
const { log: logPadrao } = require('./util/log');

const ARQUIVO_ANIVERSARIOS = 'aniversarios.json';

function ehAnoBissexto(ano) {
  return (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
}

/** Calcula quantos dias faltam até o próximo dia/mês a partir de hoje (UTC calendário). */
function diasAteAniversario(dia, mes, hoje = new Date()) {
  const anoAtual = hoje.getUTCFullYear();
  const inicioHoje = Date.UTC(anoAtual, hoje.getUTCMonth(), hoje.getUTCDate());
  const alvoAnoAtual = (mes === 2 && dia === 29 && !ehAnoBissexto(anoAtual))
    ? Date.UTC(anoAtual, 1, 28)
    : Date.UTC(anoAtual, mes - 1, dia);
  if (alvoAnoAtual >= inicioHoje) {
    return Math.round((alvoAnoAtual - inicioHoje) / 86_400_000);
  }
  const proxAno = anoAtual + 1;
  const alvoProxAno = (mes === 2 && dia === 29 && !ehAnoBissexto(proxAno))
    ? Date.UTC(proxAno, 1, 28)
    : Date.UTC(proxAno, mes - 1, dia);
  return Math.round((alvoProxAno - inicioHoje) / 86_400_000);
}

/** Valida e normaliza dd/mm para { dia, mes }. Retorna null se inválido. */
function parseDDMM(texto) {
  const m = String(texto).trim().match(/^(\d{1,2})\s*[\/\-]\s*(\d{1,2})$/);
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12) return null;
  const diasNoMes = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (dia < 1 || dia > diasNoMes[mes]) return null;
  return { dia, mes };
}

/** Chave única para a data: "MM-DD" com zero-padding. */
function chaveData(dia, mes) {
  return `${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

class Aniversarios {
  constructor({ config, client, bancos = null, log = logPadrao }) {
    this.config = config;
    this.client = client;
    this.bancos = bancos;
    this.log = log;
    this.arquivo = path.join(config.caminhos.dados, ARQUIVO_ANIVERSARIOS);
    this.enviando = false;
  }

  _lerJsonSeguro(arquivo, padrao) {
    try {
      const dados = lerJson(arquivo, padrao);
      return dados && typeof dados === 'object' ? dados : padrao;
    } catch (e) {
      this.log.error(`${path.basename(arquivo)} corrompido; tratando como vazio.`, e.message);
      return padrao;
    }
  }

  /** Lê todos os aniversários do JSON. Retorna { "userId": { dia, mes }, ... }. */
  lerTodos() {
    return this._lerJsonSeguro(this.arquivo, {});
  }

  /** Registra ou atualiza o aniversário de um usuário. */
  registrar(userId, dia, mes) {
    const dados = this.lerTodos();
    dados[userId] = { dia, mes };
    gravarJson(this.arquivo, dados);
  }

  /** Remove o aniversário de um usuário. */
  remover(userId) {
    const dados = this.lerTodos();
    delete dados[userId];
    gravarJson(this.arquivo, dados);
  }

  /** Consulta o aniversário de um usuário. Retorna { dia, mes } ou null. */
  consultar(userId) {
    const dados = this.lerTodos();
    return dados[userId] ?? null;
  }

  /** Retorna a lista de userIds cujo aniversário é hoje (inclui 29/02 em 28/02 de anos não bissextos). */
  aniversariantesDe(dia, mes, ano = null) {
    const dados = this.lerTodos();
    const incluir29Fev = ano !== null && !ehAnoBissexto(ano) && mes === 2 && dia === 28;
    return Object.entries(dados)
      .filter(([, v]) => (v.dia === dia && v.mes === mes) || (incluir29Fev && v.dia === 29 && v.mes === 2))
      .map(([userId]) => userId);
  }

  _lerParabenizados(diaStr) {
    const estado = this._lerJsonSeguro(this.config.caminhos.estado, {});
    if (estado.aniversariosDia !== diaStr || !Array.isArray(estado.aniversariosEnviados)) {
      return [];
    }
    return estado.aniversariosEnviados;
  }

  _gravarParabenizados(diaStr, ids) {
    const estado = this._lerJsonSeguro(this.config.caminhos.estado, {});
    estado.aniversariosDia = diaStr;
    estado.aniversariosEnviados = [...new Set(ids)];
    gravarJson(this.config.caminhos.estado, estado);
  }

  _montarMensagemParabens(userId) {
    if (this.bancos?.dados?.has?.('aniversarios')) {
      const modelo = this.bancos.sortear('aniversarios');
      return neutralizarMencoes(modelo).replaceAll('@usuario', () => `<@${userId}>`);
    }
    return `🎂🎉 Feliz aniversário, <@${userId}>~! Que seu dia seja cheio de coisas lindas, nya~! 🌸✨🎂`;
  }

  /**
   * Verifica e envia parabéns para aniversariantes de hoje que ainda não receberam.
   * @param {string} diaStr - Data no formato AAAA-MM-DD
   * @param {number} dia - Dia do mês
   * @param {number} mes - Mês (1-12)
   * @param {number} hora - Hora atual
   * @returns {Promise<string[]>} Ids dos aniversariantes felicitados agora.
   */
  async verificarEEnviar(diaStr, dia, mes, hora) {
    if (this.enviando || hora < this.config.horaBomDia) return [];

    const ano = Number(String(diaStr).slice(0, 4)) || null;
    const jaEnviados = this._lerParabenizados(diaStr);
    const pendentes = this.aniversariantesDe(dia, mes, ano).filter((id) => !jaEnviados.includes(id));
    if (pendentes.length === 0) return [];

    this.enviando = true;
    const enviadosAgora = [];
    try {
      const canal = await this.client.channels.fetch(this.config.bomdiaChannelId);
      if (!canal?.isTextBased?.() || typeof canal.send !== 'function') {
        this.log.error('Canal de bom dia não disponível para aniversários.');
        return [];
      }

      for (const userId of pendentes) {
        const conteudo = this._montarMensagemParabens(userId);
        await canal.send({
          content: conteudo,
          allowedMentions: { parse: [], users: [userId] },
        });
        enviadosAgora.push(userId);
        this.log.info(`Parabéns enviado para ${userId}.`);
      }

      return enviadosAgora;
    } catch (e) {
      this.log.error('Falha ao enviar parabéns de aniversário:', e);
      return enviadosAgora;
    } finally {
      if (enviadosAgora.length > 0) {
        this._gravarParabenizados(diaStr, [...jaEnviados, ...enviadosAgora]);
      }
      this.enviando = false;
    }
  }
}

module.exports = { Aniversarios, parseDDMM, chaveData, ehAnoBissexto, diasAteAniversario, ARQUIVO_ANIVERSARIOS };
