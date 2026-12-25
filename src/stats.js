'use strict';

const { gravarJson, lerJson } = require('./util/atomic');
const { log: logPadrao } = require('./util/log');

function estruturaVazia() {
  return {
    usuarios: {}, // { [userId]: { elogios, xingamentos, implicadas, comandos } }
    sons: {},     // { [nome]: plays }
  };
}

class StatsStore {
  constructor({ arquivo, log = logPadrao }) {
    this.arquivo = arquivo;
    this.log = log;
    this.dados = this._carregar();
  }

  _carregar() {
    try {
      const lido = lerJson(this.arquivo, null);
      if (!lido || typeof lido !== 'object') return estruturaVazia();
      return {
        usuarios: lido.usuarios && typeof lido.usuarios === 'object' ? lido.usuarios : {},
        sons: lido.sons && typeof lido.sons === 'object' ? lido.sons : {},
      };
    } catch (e) {
      this.log.error('stats.json corrompido; iniciando placar vazio.', e.message);
      return estruturaVazia();
    }
  }

  _salvar() {
    try {
      gravarJson(this.arquivo, this.dados);
    } catch (e) {
      this.log.warn('Não consegui salvar stats.json:', e.message);
    }
  }

  registrarUsuario(userId, campo) {
    if (!userId || !campo) return;
    const atual = this.dados.usuarios[userId] || {};
    this.dados.usuarios[userId] = {
      elogios: Number(atual.elogios || 0),
      xingamentos: Number(atual.xingamentos || 0),
      implicadas: Number(atual.implicadas || 0),
      comandos: Number(atual.comandos || 0),
      [campo]: Number(atual[campo] || 0) + 1,
    };
    this._salvar();
  }

  registrarSom(nome) {
    if (!nome) return;
    const chave = String(nome).toLowerCase();
    this.dados.sons[chave] = Number(this.dados.sons[chave] || 0) + 1;
    this._salvar();
  }

  playsDeSom(nome) {
    return Number(this.dados.sons[String(nome).toLowerCase()] || 0);
  }

  topUsuarios(campo, limite = 5) {
    return Object.entries(this.dados.usuarios)
      .map(([userId, stats]) => ({ userId, total: Number(stats?.[campo] || 0) }))
      .filter((x) => x.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, limite);
  }

  topSons(limite = 5) {
    return Object.entries(this.dados.sons)
      .map(([nome, total]) => ({ nome, total: Number(total || 0) }))
      .filter((x) => x.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, limite);
  }

  resumo() {
    return {
      elogios: this.topUsuarios('elogios', 10),
      xingamentos: this.topUsuarios('xingamentos', 10),
      implicadas: this.topUsuarios('implicadas', 10),
      sons: this.topSons(10),
    };
  }

  zerar() {
    this.dados = estruturaVazia();
    this._salvar();
  }
}

module.exports = { StatsStore };
