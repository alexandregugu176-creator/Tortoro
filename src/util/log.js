'use strict';

const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const MAX_BUFFER = 500;
const MAX_LOG_BYTES = 1024 * 1024; // 1 MB antes de rotacionar logs.jsonl

const buffer = [];
const assinantes = new Set();
let proximoId = 1;
let arquivoLogs = null;
let cancelarCanal = null;

function ts() {
  return new Date().toISOString();
}

function formatar(args) {
  return args.map((a) => (a instanceof Error ? a.stack || a.message : a));
}

function textoDe(args) {
  return formatar(args)
    .map((item) => (typeof item === 'string' ? item : util.inspect(item, { depth: 3, breakLength: 120 })))
    .join(' ');
}

function persistirLinha(entry) {
  if (!arquivoLogs) return;
  try {
    if (fs.existsSync(arquivoLogs) && fs.statSync(arquivoLogs).size > MAX_LOG_BYTES) {
      fs.renameSync(arquivoLogs, `${arquivoLogs}.old`);
    }
    fs.appendFileSync(arquivoLogs, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    /* melhor esforço: nunca derruba o bot por falha ao gravar log em disco */
  }
}

function registrar(level, consoleFn, args) {
  const timestamp = ts();
  consoleFn(timestamp, `[${level}]`, ...formatar(args));
  const entry = { id: proximoId++, ts: timestamp, level, message: textoDe(args) };
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.shift();
  persistirLinha(entry);
  for (const fn of assinantes) {
    try {
      fn(entry);
    } catch {
      /* ignora falha de consumidor */
    }
  }
}

const log = {
  info: (...a) => registrar('info', console.log, a),
  warn: (...a) => registrar('aviso', console.warn, a),
  error: (...a) => registrar('erro', console.error, a),
  recentes: (limite = 200) => buffer.slice(-Math.max(1, Math.min(MAX_BUFFER, Number(limite) || 200))),
  subscribe: (fn) => {
    assinantes.add(fn);
    return () => assinantes.delete(fn);
  },
  definirArquivo: (caminho) => {
    arquivoLogs = caminho || null;
    if (!arquivoLogs) return;
    fs.mkdirSync(path.dirname(arquivoLogs), { recursive: true });
    if (buffer.length === 0 && fs.existsSync(arquivoLogs)) {
      try {
        const linhas = fs.readFileSync(arquivoLogs, 'utf8').split(/\r?\n/).filter(Boolean).slice(-MAX_BUFFER);
        for (const l of linhas) {
          const parsed = JSON.parse(l);
          if (parsed?.ts && parsed?.level && typeof parsed?.message === 'string') {
            buffer.push({ id: proximoId++, ts: parsed.ts, level: parsed.level, message: parsed.message });
          }
        }
      } catch {
        /* ignora arquivo corrompido na carga */
      }
    }
  },
};

/** Encaminha os logs desta execução e os próximos para um canal de texto do Discord. */
async function encaminharParaCanal(client, channelId, { desde = 0 } = {}) {
  const canal = await client?.channels?.fetch?.(channelId).catch(() => null);
  if (!canal?.isTextBased?.() || typeof canal.send !== 'function') return false;

  cancelarCanal?.();
  let fila = Promise.resolve();
  const enviar = (entry) => {
    fila = fila
      .then(async () => {
        const texto = `[${entry.ts}] [${entry.level}] ${entry.message}`;
        const content = texto.length > 1950 ? `${texto.slice(0, 1949)}…` : texto;
        await canal.send({ content, allowedMentions: { parse: [] } });
      })
      .catch(() => {});
  };

  cancelarCanal = log.subscribe(enviar);
  for (const entry of log.recentes()) {
    if (Date.parse(entry.ts) >= desde) enviar(entry);
  }
  return true;
}

module.exports = { log, MAX_BUFFER, encaminharParaCanal };
