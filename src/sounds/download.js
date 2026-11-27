'use strict';

const dns = require('node:dns');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { UserError } = require('../util/errors');
const { reconhecerLinkSocial, baixarDeRedeSocial } = require('./yt-dlp');

const MAX_REDIRECIONAMENTOS = 5;

/* ---------- Bloqueio de endereços internos (proteção contra SSRF) ---------- */

const bloqueados = new net.BlockList();
for (const [base, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]) {
  bloqueados.addSubnet(base, bits, 'ipv4');
}
for (const [base, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
  ['2001::', 32], // Teredo
  ['2002::', 16], // 6to4
  ['64:ff9b::', 96], // NAT64
]) {
  bloqueados.addSubnet(base, bits, 'ipv6');
}

function enderecoBloqueado(endereco) {
  const familia = net.isIP(endereco);
  if (!familia) return true; // não é um IP válido: não arrisca
  if (familia === 4) return bloqueados.check(endereco, 'ipv4');
  const mapeado = endereco.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapeado) return bloqueados.check(mapeado[1], 'ipv4');
  const mapeadoHex = endereco.toLowerCase().match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mapeadoHex) {
    const alto = parseInt(mapeadoHex[1], 16);
    const baixo = parseInt(mapeadoHex[2], 16);
    return bloqueados.check(`${alto >> 8}.${alto & 255}.${baixo >> 8}.${baixo & 255}`, 'ipv4');
  }
  return bloqueados.check(endereco, 'ipv6');
}

/** `lookup` usado na própria conexão: a validação vale para o IP que será de fato usado. */
function lookupSeguro(hostname, opcoes, cb) {
  dns.lookup(hostname, { all: true, family: opcoes?.family, hints: opcoes?.hints }, (err, enderecos) => {
    if (err) return cb(err);
    if (!enderecos.length || enderecos.some((e) => enderecoBloqueado(e.address))) {
      return cb(new UserError('Esse link aponta para um endereço não permitido.'));
    }
    if (opcoes?.all) return cb(null, enderecos);
    return cb(null, enderecos[0].address, enderecos[0].family);
  });
}

/* ---------- Validação de URL ---------- */

function validarUrl(texto, { inseguroParaTestes = false } = {}) {
  let url;
  try {
    url = new URL(texto);
  } catch {
    throw new UserError('Esse link não é válido.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UserError('Só aceito links http ou https.');
  }
  if (url.username || url.password) throw new UserError('Links com usuário e senha não são aceitos.');
  if (!inseguroParaTestes) {
    const porta = url.port || (url.protocol === 'https:' ? '443' : '80');
    if (porta !== '80' && porta !== '443') throw new UserError('Só aceito links nas portas padrão (80 e 443).');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && enderecoBloqueado(host)) throw new UserError('Esse link aponta para um endereço não permitido.');
  }
  return url;
}

/* ---------- Download ---------- */

function baixarUmaVez(url, destino, { maxBytes, timeoutMs, inseguroParaTestes }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    let concluido = false;
    let saida = null;
    const terminar = (erro, valor) => {
      if (concluido) return;
      concluido = true;
      clearTimeout(relogio);
      if (erro) {
        saida?.destroy();
        req.destroy();
        fs.rm(destino, { force: true }, () => reject(erro));
      } else {
        resolve(valor);
      }
    };

    const req = lib.request(
      url,
      {
        method: 'GET',
        headers: { 'User-Agent': 'TotoroBot/2.0', Accept: '*/*' },
        lookup: inseguroParaTestes ? undefined : lookupSeguro,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          return terminar(null, { redirecionar: new URL(res.headers.location, url).toString() });
        }
        if (status !== 200) {
          res.resume();
          return terminar(new UserError(`O link respondeu com erro (HTTP ${status}).`));
        }
        const declarado = Number(res.headers['content-length']);
        if (Number.isFinite(declarado) && declarado > maxBytes) {
          res.resume();
          return terminar(new UserError('O arquivo passa do limite de 10 MB.'));
        }
        let total = 0;
        saida = fs.createWriteStream(destino);
        saida.on('error', terminar);
        res.on('error', terminar);
        res.on('aborted', () => terminar(new UserError('O download foi interrompido.')));
        res.on('data', (pedaco) => {
          total += pedaco.length;
          if (total > maxBytes) terminar(new UserError('O arquivo passa do limite de 10 MB.'));
        });
        saida.on('finish', () => terminar(null, { bytes: total }));
        res.pipe(saida);
      },
    );
    const relogio = setTimeout(() => terminar(new UserError('O download demorou demais.')), timeoutMs);
    req.on('error', (e) => terminar(e instanceof UserError ? e : new UserError('Não consegui baixar esse link.')));
    req.end();
  });
}

/**
 * Baixa `urlTexto` para `destino`, com limite de bytes e tempo desde o início, seguindo
 * redirecionamentos (validando cada salto). Rejeita endereços internos.
 */
async function baixarArquivo(urlTexto, destino, { maxBytes, maxSegundos = 30, ytDlpPath, timeoutMs = 30_000, inseguroParaTestes = false } = {}) {
  if (reconhecerLinkSocial(urlTexto)) return baixarDeRedeSocial(urlTexto, destino, { maxBytes, maxSegundos, ytDlpPath });
  const limite = Date.now() + timeoutMs;
  let atual = urlTexto;
  for (let salto = 0; salto <= MAX_REDIRECIONAMENTOS; salto++) {
    const url = validarUrl(atual, { inseguroParaTestes });
    const restante = limite - Date.now();
    if (restante <= 0) throw new UserError('O download demorou demais.');
    const r = await baixarUmaVez(url, destino, { maxBytes, timeoutMs: restante, inseguroParaTestes });
    if (r.redirecionar) {
      atual = r.redirecionar;
      continue;
    }
    return r.bytes;
  }
  throw new UserError('O link redireciona vezes demais.');
}

module.exports = { baixarArquivo, enderecoBloqueado, validarUrl, lookupSeguro };
