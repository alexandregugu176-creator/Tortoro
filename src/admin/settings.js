'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ActivityType } = require('discord.js');
const { gravarJson, lerJson } = require('../util/atomic');
const {
  CANAL_BOAS_VINDAS_ID,
  CANAL_DESPEDIDA_ID,
  CANAL_APRESENTACAO_ID,
  CANAL_CHAT_ID,
  DEFAULT_TEMPLATE,
  DEFAULT_FAREWELL_TEMPLATE,
} = require('../boasvindas');
const { LIMITES } = require('../config');
const { log: logPadrao } = require('../util/log');

const PRESENCE_TYPES = {
  Playing: ActivityType.Playing,
  Listening: ActivityType.Listening,
  Watching: ActivityType.Watching,
  Competing: ActivityType.Competing,
};

const VALID_STATUSES = new Set(['online', 'idle', 'dnd', 'invisible']);

function padraoAdminConfig(config = null) {
  return {
    maintenance: false,
    presence: {
      status: 'online',
      type: 'Listening',
      text: '~help 🌸',
    },
    boasVindas: {
      ativo: true,
      canalBoasVindasId: CANAL_BOAS_VINDAS_ID,
      canalApresentacaoId: CANAL_APRESENTACAO_ID,
      canalChatId: CANAL_CHAT_ID,
      mensagem: DEFAULT_TEMPLATE,
    },
    despedida: {
      ativo: true,
      canalDespedidaId: CANAL_DESPEDIDA_ID,
      mensagem: DEFAULT_FAREWELL_TEMPLATE,
    },
    geral: {
      cargoBomDiaId: config?.bomdiaRoleId || '1289356378430902395',
      kennyUserId: config?.kennyUserId || '1196628008572813424',
      troncoUserId: config?.troncoUserId || '846805378607218738',
      maxSons: config?.limites?.MAX_SONS || LIMITES.MAX_SONS,
      apagarComandosSom: false,
      somEntradaAtivo: true,
    },
    gatilhosCustomizados: [],
  };
}

class AdminSettings {
  constructor({ arquivo, config = null, log = logPadrao }) {
    this.arquivo = arquivo;
    this.config = config;
    this.log = log;
    this.dados = this._carregar();
  }

  _carregar() {
    const padrao = padraoAdminConfig(this.config);
    try {
      const lido = lerJson(this.arquivo, {});
      if (!lido || typeof lido !== 'object') return padrao;
      const despedidaLida = { ...(lido.despedida || {}) };
      // Configurações antigas guardavam o canal de boas-vindas como padrão da despedida.
      if (despedidaLida.canalDespedidaId === CANAL_BOAS_VINDAS_ID) {
        despedidaLida.canalDespedidaId = CANAL_DESPEDIDA_ID;
      }
      return {
        maintenance: Boolean(lido.maintenance),
        presence: { ...padrao.presence, ...(lido.presence || {}) },
        boasVindas: { ...padrao.boasVindas, ...(lido.boasVindas || {}) },
        despedida: { ...padrao.despedida, ...despedidaLida },
        geral: { ...padrao.geral, ...(lido.geral || {}) },
        gatilhosCustomizados: Array.isArray(lido.gatilhosCustomizados) ? lido.gatilhosCustomizados : [],
      };
    } catch (e) {
      this.log.error('admin-config.json corrompido; usando configuração padrão.', e.message);
      return padrao;
    }
  }

  get() {
    return this.dados;
  }

  atualizar(parcial) {
    this.dados = {
      ...this.dados,
      ...parcial,
      presence: { ...this.dados.presence, ...(parcial.presence || {}) },
      boasVindas: { ...this.dados.boasVindas, ...(parcial.boasVindas || {}) },
      despedida: { ...this.dados.despedida, ...(parcial.despedida || {}) },
      geral: { ...this.dados.geral, ...(parcial.geral || {}) },
      gatilhosCustomizados: Array.isArray(parcial.gatilhosCustomizados)
        ? parcial.gatilhosCustomizados
        : this.dados.gatilhosCustomizados,
    };
    gravarJson(this.arquivo, this.dados);
    return this.dados;
  }
}

/** Copia bancos padrão para BANCOS_DIR quando apontar para uma pasta persistente ainda sem arquivos. */
function seedBancosDir(bancosDir, bancosPadrao, log = logPadrao) {
  if (!bancosDir || path.resolve(bancosDir) === path.resolve(bancosPadrao)) return;
  fs.mkdirSync(bancosDir, { recursive: true });
  if (!fs.existsSync(bancosPadrao)) return;
  for (const arquivo of fs.readdirSync(bancosPadrao)) {
    if (!arquivo.endsWith('.txt')) continue;
    const destino = path.join(bancosDir, arquivo);
    if (!fs.existsSync(destino)) {
      fs.copyFileSync(path.join(bancosPadrao, arquivo), destino);
      log.info(`Banco padrão ${arquivo} copiado para ${bancosDir}.`);
    }
  }
}

function aplicarPresenca(client, presence) {
  if (!client?.user?.setPresence || !presence) return;
  const status = VALID_STATUSES.has(presence.status) ? presence.status : 'online';
  const text = String(presence.text || '').trim();
  const type = PRESENCE_TYPES[presence.type] ?? ActivityType.Listening;
  client.user.setPresence({
    status,
    activities: text ? [{ name: text.slice(0, 128), type }] : [],
  });
}

module.exports = { AdminSettings, seedBancosDir, aplicarPresenca, PRESENCE_TYPES, VALID_STATUSES, padraoAdminConfig };
