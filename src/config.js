'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const LIMITES = Object.freeze({
  MAX_SONS: 20,
  MAX_SOM_SEGUNDOS: 30,
  MAX_SOM_BYTES: 10 * 1024 * 1024,
  IDLE_MS: 2 * 60 * 1000,
});

const FUSO = 'America/Sao_Paulo';
const HORA_BOMDIA = 6;
const PREFIXO = '~';
const DEFAULT_BOMDIA_ROLE_ID = '1289356378430902395';
const DEFAULT_KENNY_USER_ID = '1196628008572813424';
const DEFAULT_TRONCO_USER_ID = '846805378607218738';

/** Lê o conteúdo de um .env (KEY=VALUE, aspas simples/duplas, comentários com #). */
function parseEnv(texto) {
  const out = {};
  for (const bruta of String(texto).replace(/^﻿/, '').split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith('#')) continue;
    const m = linha.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let valor = m[2].trim();
    const aspas = valor[0];
    if ((aspas === '"' || aspas === "'") && valor.endsWith(aspas) && valor.length >= 2) {
      valor = valor.slice(1, -1);
    } else {
      valor = valor.replace(/\s+#.*$/, '');
    }
    out[m[1]] = valor;
  }
  return out;
}

/** Carrega o .env para process.env sem sobrescrever variáveis já definidas pelo host. */
function carregarEnv(arquivo = path.join(ROOT, '.env')) {
  if (!fs.existsSync(arquivo)) return;
  const vars = parseEnv(fs.readFileSync(arquivo, 'utf8'));
  for (const [k, v] of Object.entries(vars)) {
    if (process.env[k] === undefined || process.env[k] === '') process.env[k] = v;
  }
}

const ehSnowflake = (v) => typeof v === 'string' && /^\d{15,25}$/.test(v);

function lerConfig(env = process.env) {
  const problemas = [];
  const token = (env.DISCORD_TOKEN || '').trim();
  const canal = (env.BOMDIA_CHANNEL_ID || '').trim();
  const cargo = (env.REMSOM_ROLE_ID || '').trim();
  const cargoBomDia = (env.BOMDIA_ROLE_ID || DEFAULT_BOMDIA_ROLE_ID).trim();
  const kennyUserId = (env.KENNY_USER_ID || DEFAULT_KENNY_USER_ID).trim();
  const troncoUserId = (env.TRONCO_USER_ID || DEFAULT_TRONCO_USER_ID).trim();
  const maxSonsBruto = (env.MAX_SONS || '').trim();
  const maxSons = maxSonsBruto ? Number(maxSonsBruto) : LIMITES.MAX_SONS;
  const servidor = (env.GUILD_ID || '').trim();
  const dataDir = (env.DATA_DIR || '').trim();
  const bancosDir = (env.BANCOS_DIR || '').trim();
  const adminSecret = (env.TOTORO_API_SECRET || '').trim();
  const adminPassword = (env.ADMIN_PASSWORD || '').trim();
  const adminOwnerId = (env.ADMIN_OWNER_ID || '994384306266980392').trim();
  const adminPort = Number(env.ADMIN_PORT || env.PORT || 3000);
  const adminHost = (env.ADMIN_HOST || '0.0.0.0').trim();
  const adminEnabled = env.ADMIN_ENABLED !== 'false';
  const tunnelEnabled = env.CLOUDFLARE_TUNNEL !== 'false';
  const cloudflaredPath = (env.CLOUDFLARED_PATH || '').trim();

  if (!token) problemas.push('DISCORD_TOKEN não foi definido.');
  if (!ehSnowflake(canal)) problemas.push('BOMDIA_CHANNEL_ID ausente ou inválido (precisa ser o ID numérico do canal).');
  if (cargo && !ehSnowflake(cargo)) problemas.push('REMSOM_ROLE_ID inválido (precisa ser o ID numérico do cargo).');
  if (cargoBomDia && !ehSnowflake(cargoBomDia)) problemas.push('BOMDIA_ROLE_ID inválido (precisa ser o ID numérico do cargo).');
  if (kennyUserId && !ehSnowflake(kennyUserId)) problemas.push('KENNY_USER_ID inválido (precisa ser o ID numérico do usuário).');
  if (troncoUserId && !ehSnowflake(troncoUserId)) problemas.push('TRONCO_USER_ID inválido (precisa ser o ID numérico do usuário).');
  if (!Number.isInteger(maxSons) || maxSons < 1 || maxSons > 200) {
    problemas.push('MAX_SONS inválido (precisa ser um número inteiro entre 1 e 200).');
  }
  if (servidor && !ehSnowflake(servidor)) problemas.push('GUILD_ID inválido (precisa ser o ID numérico do servidor).');
  if (adminOwnerId && !ehSnowflake(adminOwnerId)) {
    problemas.push('ADMIN_OWNER_ID inválido (precisa ser o ID numérico do usuário no Discord).');
  }
  if (adminEnabled && (!Number.isInteger(adminPort) || adminPort < 0 || adminPort > 65535)) {
    problemas.push('ADMIN_PORT inválido (precisa ser uma porta entre 0 e 65535).');
  }
  if (problemas.length) {
    const erro = new Error('Configuração inválida:\n - ' + problemas.join('\n - '));
    erro.problemas = problemas;
    throw erro;
  }

  const dados = dataDir ? path.resolve(dataDir) : path.join(ROOT, 'data');
  const bancosPadrao = path.join(ROOT, 'bancos');
  const bancos = bancosDir ? path.resolve(bancosDir) : bancosPadrao;
  return Object.freeze({
    token,
    bomdiaChannelId: canal,
    bomdiaRoleId: cargoBomDia || DEFAULT_BOMDIA_ROLE_ID,
    kennyUserId: kennyUserId || DEFAULT_KENNY_USER_ID,
    troncoUserId: troncoUserId || DEFAULT_TRONCO_USER_ID,
    remsomRoleId: cargo || null,
    guildId: servidor || null,
    prefixo: PREFIXO,
    fuso: FUSO,
    horaBomDia: HORA_BOMDIA,
    limites: Object.freeze({ ...LIMITES, MAX_SONS: maxSons }),
    admin: Object.freeze({
      enabled: adminEnabled,
      host: adminHost,
      port: adminPort,
      secret: adminSecret,
      password: adminPassword,
      ownerUserId: adminOwnerId || null,
      tunnelEnabled,
      cloudflaredPath,
      shardcloudApiKey: (env.SHARDCLOUD_API_KEY || '').trim(),
      shardcloudAppId: (env.SHARDCLOUD_BOT_APP_ID || '').trim(),
      shardcloudApiBase: (env.SHARDCLOUD_API_BASE || 'https://shardcloud.app/api').trim().replace(/\/+$/, ''),
    }),
    caminhos: Object.freeze({
      raiz: ROOT,
      bancos,
      bancosPadrao,
      dados,
      bin: path.join(dados, 'bin'),
      dashboardPublic: path.join(ROOT, 'src', 'admin', 'public'),
      sons: path.join(dados, 'sons'),
      tmp: path.join(dados, 'tmp'),
      estado: path.join(dados, 'estado.json'),
      indiceSons: path.join(dados, 'sons.json'),
      adminConfig: path.join(dados, 'admin-config.json'),
      stats: path.join(dados, 'stats.json'),
      lembretes: path.join(dados, 'lembretes.json'),
      meusom: path.join(dados, 'meusom.json'),
      logs: path.join(dados, 'logs.jsonl'),
    }),
  });
}

module.exports = { lerConfig, carregarEnv, parseEnv, LIMITES, FUSO, HORA_BOMDIA, PREFIXO, ROOT };
