'use strict';

const LIMITE_DISCORD = 2000;

const sortear = (lista, rnd = Math.random) => lista[Math.floor(rnd() * lista.length)];

/**
 * Sorteia um item de `lista` evitando repetir os últimos itens de `ultimas` (do mais antigo ao mais recente).
 * Se não restarem opções (ex.: banco pequeno), relaxa removendo primeiro os itens mais antigos do histórico.
 */
function sortearSemRepetir(lista, ultimas = [], rnd = Math.random) {
  for (let i = 0; i < ultimas.length; i++) {
    const bloquear = ultimas.slice(i);
    const candidatas = lista.filter((item) => !bloquear.includes(item));
    if (candidatas.length) return sortear(candidatas, rnd);
  }
  return sortear(lista, rnd);
}

function truncar(texto, max = LIMITE_DISCORD) {
  const s = String(texto);
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

/** minúsculas, sem acento, sem pontuação, letras repetidas viram uma só ("amooo" -> "amo"). */
function normalizar(texto) {
  return String(texto)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(\p{L})\1+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ids de usuários mencionados diretamente no texto (<@id> ou <@!id>), sem repetição, na ordem. */
function idsMencionados(conteudo) {
  const ids = [];
  for (const m of String(conteudo).matchAll(/<@!?(\d{15,25})>/g)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

function removerMencoesDeUsuario(conteudo) {
  return String(conteudo).replace(/<@!?\d{15,25}>/g, ' ');
}

/** Desarma @everyone, @here e menções de cargo em texto que veio de fora (bancos, ~escolhe, DMs). */
function neutralizarMencoes(texto) {
  return String(texto)
    .replace(/@(everyone|here)/gi, '@​$1')
    .replace(/<@&\d+>/g, '[cargo]');
}

function formatarDuracao(ms) {
  const total = Math.max(1, Math.ceil(ms / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return s ? `${m}min ${s}s` : `${m}min`;
}

module.exports = {
  LIMITE_DISCORD,
  sortear,
  sortearSemRepetir,
  truncar,
  normalizar,
  idsMencionados,
  removerMencoesDeUsuario,
  neutralizarMencoes,
  formatarDuracao,
};
