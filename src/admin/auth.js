'use strict';

const crypto = require('node:crypto');

const COOKIE_NAME = 'totoro_admin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TENTATIVAS = 8;
const JANELA_BLOQUEIO_MS = 10 * 60 * 1000;

function sha256(texto) {
  return crypto.createHash('sha256').update(String(texto ?? ''), 'utf8').digest();
}

function compararSeguro(a, b) {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function hmac(texto, secret) {
  return crypto.createHmac('sha256', secret).update(texto, 'utf8').digest('base64url');
}

function gerarSenhaAleatoria(bytes = 12) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function criarTokenSessao(secret, agora = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ sub: 'owner', exp: agora + SESSION_TTL_MS }), 'utf8').toString('base64url');
  return `${payload}.${hmac(payload, secret)}`;
}

function verificarTokenSessao(token, secret, agora = Date.now()) {
  if (!token || typeof token !== 'string') return false;
  const partes = token.split('.');
  if (partes.length !== 2) return false;
  const [payload, sig] = partes;
  if (!compararSeguro(sig, hmac(payload, secret))) return false;
  try {
    const dados = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return dados?.sub === 'owner' && typeof dados?.exp === 'number' && dados.exp > agora;
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const par of String(header).split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1) continue;
    const k = par.slice(0, idx).trim();
    const v = par.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function criarAuth({ password, sessionSecret }) {
  const senhaAtiva = password || gerarSenhaAleatoria();
  const segredoSessao = sessionSecret || crypto.randomBytes(32).toString('hex');
  const tentativas = new Map();

  function ipDe(req) {
    const cf = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cf) return cf;
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return fwd || req.socket?.remoteAddress || 'unknown';
  }

  function limparAntigos(agora) {
    for (const [ip, info] of tentativas) {
      if (agora - info.inicio > JANELA_BLOQUEIO_MS) tentativas.delete(ip);
    }
  }

  function estaBloqueado(ip, agora = Date.now()) {
    limparAntigos(agora);
    const info = tentativas.get(ip);
    return Boolean(info && info.contagem >= MAX_TENTATIVAS);
  }

  function registrarFalha(ip, agora = Date.now()) {
    const atual = tentativas.get(ip);
    if (!atual || agora - atual.inicio > JANELA_BLOQUEIO_MS) {
      tentativas.set(ip, { contagem: 1, inicio: agora });
    } else {
      atual.contagem += 1;
    }
  }

  function estaAutenticado(req) {
    const cookies = parseCookies(req.headers.cookie);
    return verificarTokenSessao(cookies[COOKIE_NAME], segredoSessao);
  }

  function cookieHeader(valor, maxAgeSegundos, req) {
    const isHttps = Boolean(req.socket?.encrypted || req.headers['x-forwarded-proto'] === 'https');
    const partes = [
      `${COOKIE_NAME}=${encodeURIComponent(valor)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSegundos}`,
    ];
    if (isHttps) partes.push('Secure');
    return partes.join('; ');
  }

  function tentarLogin(req, body) {
    const ip = ipDe(req);
    if (estaBloqueado(ip)) {
      return { status: 429, body: { error: 'Muitas tentativas incorretas. Aguarde alguns minutos.' } };
    }
    const recebida = String(body?.password || '');
    if (!compararSeguro(recebida, senhaAtiva)) {
      registrarFalha(ip);
      return { status: 401, body: { error: 'Senha incorreta.' } };
    }
    tentativas.delete(ip);
    const token = criarTokenSessao(segredoSessao);
    return {
      status: 200,
      cookie: cookieHeader(token, Math.floor(SESSION_TTL_MS / 1000), req),
      body: { ok: true },
    };
  }

  function logoutCookie(req) {
    return cookieHeader('', 0, req);
  }

  return {
    senha: senhaAtiva,
    estaAutenticado,
    tentarLogin,
    logoutCookie,
  };
}

module.exports = {
  COOKIE_NAME,
  compararSeguro,
  gerarSenhaAleatoria,
  criarTokenSessao,
  verificarTokenSessao,
  parseCookies,
  criarAuth,
};
