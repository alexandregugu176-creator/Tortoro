'use strict';

const path = require('node:path');
const { gravarJson, lerJson } = require('./util/atomic');
const { log: logPadrao } = require('./util/log');

const ARQUIVO_ANIVERSARIOS = 'aniversarios.json';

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
  constructor({ config, client, log = logPadrao }) {
    this.config = config;
    this.client = client;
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

  /** Retorna a lista de userIds cujo aniversário é hoje (dia e mês). */
  aniversariantesDe(dia, mes) {
    const dados = this.lerTodos();
    return Object.entries(dados)
      .filter(([, v]) => v.dia === dia && v.mes === mes)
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

    const jaEnviados = this._lerParabenizados(diaStr);
    const pendentes = this.aniversariantesDe(dia, mes).filter((id) => !jaEnviados.includes(id));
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
        const conteudo = `🎂🎉 Feliz aniversário, <@${userId}>~! Que seu dia seja cheio de coisas lindas, nya~! 🌸✨🎂`;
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

module.exports = { Aniversarios, parseDDMM, chaveData, ARQUIVO_ANIVERSARIOS };
