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
    const servidor = (env.GUILD_ID || '').trim();
    const dataDir = (env.DATA_DIR || '').trim();

    if (!token) problemas.push('DISCORD_TOKEN não foi definido.');
    if (!ehSnowflake(canal)) problemas.push('BOMDIA_CHANNEL_ID ausente ou inválido (precisa ser o ID numérico do canal).');
    if (cargo && !ehSnowflake(cargo)) problemas.push('REMSOM_ROLE_ID inválido (precisa ser o ID numérico do cargo).');
    if (servidor && !ehSnowflake(servidor)) problemas.push('GUILD_ID inválido (precisa ser o ID numérico do servidor).');
    if (problemas.length) {
        const erro = new Error('Configuração inválida:\n - ' + problemas.join('\n - '));
        erro.problemas = problemas;
        throw erro;
    }

    const dados = dataDir ? path.resolve(dataDir) : path.join(ROOT, 'data');
    return Object.freeze({
        token,
        bomdiaChannelId: canal,
        remsomRoleId: cargo || null,
        guildId: servidor || null,
        prefixo: PREFIXO,
        fuso: FUSO,
        horaBomDia: HORA_BOMDIA,
        limites: LIMITES,
        caminhos: Object.freeze({
            raiz: ROOT,
            bancos: path.join(ROOT, 'bancos'),
            dados,
            sons: path.join(dados, 'sons'),
            tmp: path.join(dados, 'tmp'),
            estado: path.join(dados, 'estado.json'),
            indiceSons: path.join(dados, 'sons.json'),
        }),
    });
}

module.exports = { lerConfig, carregarEnv, parseEnv, LIMITES, FUSO, HORA_BOMDIA, PREFIXO, ROOT };

