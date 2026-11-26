'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** Grava JSON de forma atômica (arquivo temporário + rename). */
function gravarJson(arquivo, dados) {
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    const tmp = `${arquivo}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(dados, null, 2), 'utf8');
    fs.renameSync(tmp, arquivo);
}

/** Lê JSON; devolve `padrao` se o arquivo não existir. Lança se estiver corrompido. */
function lerJson(arquivo, padrao) {
    let bruto;
    try {
        bruto = fs.readFileSync(arquivo, 'utf8');
    } catch (e) {
        if (e.code === 'ENOENT') return padrao;
        throw e;
    }
    return JSON.parse(bruto);
}

module.exports = { gravarJson, lerJson };

