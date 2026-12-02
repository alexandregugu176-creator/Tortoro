'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Bancos } = require('../src/bancos');
const { Cooldowns } = require('../src/cooldowns');
const { lerConfig } = require('../src/config');
const { Aniversarios } = require('../src/aniversario');

const silencioso = { info() {}, warn() {}, error() {} };
const ROOT = path.resolve(__dirname, '..');

function pastaTemp(prefixo = 'totoro-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
}

function configDeTeste(dados, extra = {}) {
  const base = lerConfig({
    DISCORD_TOKEN: 'x',
    BOMDIA_CHANNEL_ID: '111111111111111111',
    REMSOM_ROLE_ID: '222222222222222222',
    DATA_DIR: dados,
    ...extra,
  });
  return base;
}

function bancosReais() {
  const b = new Bancos({ dir: path.join(ROOT, 'bancos'), log: silencioso });
  b.carregarTudo();
  return b;
}

/** Mensagem simulada: registra tudo o que o Totoro responde em `chamadas`. */
function mensagem({
  conteudo,
  autor = '100000000000000001',
  bot = false,
  cargos = [],
  canalVoz = null,
  mencoes = [],
  anexos = [],
  referencia = null,
  respondida = null,
  repliedUser = null,
  guildId = '900000000000000001',
  nome = 'Fulano',
} = {}) {
  const chamadas = [];
  const usuarios = new Map(
    mencoes.map((m) => {
      const u = typeof m === 'string' ? { id: m } : m;
      return [u.id, { enviadas: [], send: async function (o) { this.enviadas.push(o); }, ...u }];
    }),
  );
  const canal = { id: 'canal-texto', send: async (o) => chamadas.push({ tipo: 'send', ...o }) };
  const guild = { id: guildId, voiceAdapterCreator: () => ({}) };
  const msg = {
    content: conteudo,
    author: { id: autor, bot, username: nome },
    webhookId: null,
    system: false,
    guild,
    channelId: canal.id,
    channel: canal,
    member: {
      displayName: nome,
      roles: { cache: { has: (id) => cargos.includes(id) } },
      voice: { channel: canalVoz, channelId: canalVoz?.id ?? null },
    },
    mentions: { users: usuarios, repliedUser },
    attachments: { first: () => anexos[0] },
    reference: referencia ? { messageId: referencia } : null,
    fetchReference: async () => {
      if (!respondida) throw new Error('sem acesso');
      return respondida;
    },
    reply: async (o) => chamadas.push({ tipo: 'reply', ...o }),
    delete: async () => {
      msg.deletada = true;
    },
    deletada: false,
    chamadas,
    usuarios,
  };
  return msg;
}

function contexto(extra = {}) {
  let t = 1_000_000;
  const relogio = { agora: () => t, avancar: (ms) => (t += ms) };
  const dados = pastaTemp();
  const cfg = configDeTeste(dados);
  require('node:fs').mkdirSync(cfg.caminhos.dados, { recursive: true });
  const aniversarios = new Aniversarios({
    config: cfg,
    client: { channels: { fetch: async () => ({ isTextBased: () => true, send: async () => {} }) } },
    log: silencioso,
  });
  return {
    relogio,
    ctx: {
      config: cfg,
      prefixo: '~',
      bancos: bancosReais(),
      cooldowns: new Cooldowns(relogio.agora),
      rnd: () => 0,
      log: silencioso,
      botId: '999999999999999999',
      sons: { tem: () => false },
      voice: {},
      aniversarios,
      ...extra,
    },
  };
}

module.exports = { silencioso, ROOT, pastaTemp, configDeTeste, bancosReais, mensagem, contexto };
