'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizar, sortearSemRepetir, LIMITE_DISCORD } = require('./util/text');
const { log: logPadrao } = require('./util/log');

const MAX_ENTRADA = 1900;

/* ---------- Parsers ---------- */

function linhasDe(texto) {
  return String(texto).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.replace(/\s+$/, ''));
}

/** Linha em branco separa entradas; linhas seguidas formam a mesma entrada. */
function parseBlocos(texto) {
  const entradas = [];
  let atual = [];
  const fechar = () => {
    if (atual.length) entradas.push(atual.join('\n').trim());
    atual = [];
  };
  for (const linha of linhasDe(texto)) {
    if (linha.trim() === '') fechar();
    else atual.push(linha);
  }
  fechar();
  return entradas.filter(Boolean);
}

function chaveCabecalho(linha) {
  const t = linha.trim();
  if (!t.endsWith(':')) return null;
  return normalizar(t.slice(0, -1));
}

/**
 * Arquivo com seções. `cabecalhos` mapeia o nome normalizado do cabeçalho para a chave da seção.
 * O cabeçalho pode vir colado na primeira entrada (sem linha em branco) e nunca entra no sorteio.
 */
function parseSecoes(texto, cabecalhos) {
  const secoes = {};
  for (const chave of Object.values(cabecalhos)) secoes[chave] = [];
  let atualSecao = null;
  let atual = [];
  const fechar = () => {
    if (atual.length) {
      const entrada = atual.join('\n').trim();
      if (entrada) secoes[atualSecao].push(entrada);
    }
    atual = [];
  };
  for (const linha of linhasDe(texto)) {
    if (linha.trim() === '') {
      fechar();
      continue;
    }
    const chaveLinha = chaveCabecalho(linha);
    if (chaveLinha !== null && Object.hasOwn(cabecalhos, chaveLinha)) {
      fechar();
      atualSecao = cabecalhos[chaveLinha];
      continue;
    }
    if (atualSecao === null) {
      throw new Error(`Conteúdo antes do primeiro cabeçalho de seção: "${linha.slice(0, 40)}"`);
    }
    atual.push(linha);
  }
  fechar();
  return secoes;
}

/** Uma expressão por linha; ignora linhas vazias e comentários (#). */
function parseLinhas(texto) {
  return linhasDe(texto)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

/* ---------- Validações ---------- */

function exigirEntradas(lista, nome, min = 1) {
  if (lista.length < min) throw new Error(`"${nome}" precisa ter pelo menos ${min} entrada(s); encontrei ${lista.length}.`);
  for (const e of lista) {
    if (e.length > MAX_ENTRADA) {
      throw new Error(`Uma entrada de "${nome}" passa de ${MAX_ENTRADA} caracteres: "${e.slice(0, 40)}…"`);
    }
  }
}

const definicoes = {
  estilos_musicais: {
    arquivo: 'estilos_musicais.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'estilos_musicais'),
  },
  fun_facts: {
    arquivo: 'fun_facts.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'fun_facts'),
  },
  musicas: {
    arquivo: 'musicas.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'musicas'),
  },
  xingamentos: {
    arquivo: 'xingamentos.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'xingamentos'),
  },
  elogios: {
    arquivo: 'elogios.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'elogios'),
  },
  msozinho: {
    arquivo: 'msozinho.txt',
    ler: parseBlocos,
    validar: (d) => exigirEntradas(d, 'msozinho'),
  },
  bomdia: {
    arquivo: 'bomdia.txt',
    ler: parseBlocos,
    validar: (d) => {
      exigirEntradas(d, 'bomdia', 2);
      if (new Set(d).size < 2) throw new Error('"bomdia" precisa ter pelo menos duas mensagens distintas.');
    },
  },
  modelos: {
    arquivo: 'modelos.txt',
    ler: (t) => parseSecoes(t, { elogios: 'elogios', xingamentos: 'xingamentos' }),
    validar: (d) => {
      exigirEntradas(d.elogios, 'modelos > Elogios');
      exigirEntradas(d.xingamentos, 'modelos > Xingamentos');
      for (const m of d.elogios) {
        if (!m.includes('@usuario') || !m.includes('{elogio}')) {
          throw new Error(`Modelo de elogio sem @usuario ou {elogio}: "${m.slice(0, 50)}"`);
        }
      }
      for (const m of d.xingamentos) {
        if (!m.includes('@usuario') || !m.includes('{xingamento}')) {
          throw new Error(`Modelo de xingamento sem @usuario ou {xingamento}: "${m.slice(0, 50)}"`);
        }
      }
    },
  },
  p_chaves: {
    arquivo: 'p_chaves.txt',
    ler: (t) =>
      parseSecoes(t, {
        perguntas: 'perguntas',
        'relacionado a amor': 'amor',
        afirmacoes: 'afirmacoes',
      }),
    validar: (d) => {
      exigirEntradas(d.perguntas, 'p_chaves > Perguntas');
      exigirEntradas(d.amor, 'p_chaves > Relacionado a amor');
      exigirEntradas(d.afirmacoes, 'p_chaves > Afirmações');
    },
  },
  gatilhos_amor: {
    arquivo: 'gatilhos_amor.txt',
    ler: (t) => parseLinhas(t),
    validar: (d) => {
      exigirEntradas(d, 'gatilhos_amor');
      if (d.some((g) => normalizar(g) === '')) throw new Error('Há um gatilho de amor sem letras ou números.');
    },
    /** Guarda a versão normalizada, pronta para comparar. */
    preparar: (d) => ({ originais: d, normalizados: [...new Set(d.map(normalizar))] }),
  },
};

/* ---------- Carregador com recarga automática ---------- */

class Bancos {
  constructor({ dir, log = logPadrao, intervaloVerificacaoMs = 30_000, atrasoRecargaMs = 300 } = {}) {
    this.dir = dir;
    this.log = log;
    this.intervaloVerificacaoMs = intervaloVerificacaoMs;
    this.atrasoRecargaMs = atrasoRecargaMs;
    this.dados = new Map();
    this.historico = new Map();
    this.assinaturas = new Map();
    this.pendentes = new Map();
    this.watcher = null;
    this.timer = null;
  }

  assinatura(nome) {
    const st = fs.statSync(path.join(this.dir, definicoes[nome].arquivo));
    return `${st.mtimeMs}:${st.size}`;
  }

  /** Lê, valida e (se tudo certo) troca a versão em uso. Lança em caso de erro. */
  tentarCarregar(nome) {
    const def = definicoes[nome];
    const arquivo = path.join(this.dir, def.arquivo);
    const texto = fs.readFileSync(arquivo, 'utf8');
    const dados = def.ler(texto);
    def.validar(dados);
    this.dados.set(nome, def.preparar ? def.preparar(dados) : dados);
  }

  /** Carga inicial: se algum banco estiver inválido, não há versão anterior, então falha. */
  carregarTudo() {
    const erros = [];
    for (const nome of Object.keys(definicoes)) {
      try {
        this.assinaturas.set(nome, this.assinatura(nome));
        this.tentarCarregar(nome);
      } catch (e) {
        erros.push(`${definicoes[nome].arquivo}: ${e.message}`);
      }
    }
    if (erros.length) throw new Error('Bancos inválidos:\n - ' + erros.join('\n - '));
  }

  /** Recarga: erro registrado, versão anterior continua valendo. */
  recarregar(nome) {
    const def = definicoes[nome];
    let assinatura;
    try {
      assinatura = this.assinatura(nome);
    } catch (e) {
      this.log.warn(`Não consegui ler ${def.arquivo} agora (${e.code || e.message}); mantendo a versão anterior.`);
      return false;
    }
    this.assinaturas.set(nome, assinatura);
    try {
      this.tentarCarregar(nome);
      this.log.info(`Banco ${def.arquivo} recarregado.`);
      return true;
    } catch (e) {
      this.log.error(`Edição inválida em ${def.arquivo}; continuo usando a última versão válida. Motivo: ${e.message}`);
      return false;
    }
  }

  agendarRecarga(nome) {
    clearTimeout(this.pendentes.get(nome));
    const t = setTimeout(() => {
      this.pendentes.delete(nome);
      this.recarregar(nome);
    }, this.atrasoRecargaMs);
    t.unref?.();
    this.pendentes.set(nome, t);
  }

  /** Compara arquivo com a última assinatura vista; recarrega só o que mudou. */
  verificarMudancas() {
    for (const nome of Object.keys(definicoes)) {
      let atual;
      try {
        atual = this.assinatura(nome);
      } catch {
        continue;
      }
      if (atual !== this.assinaturas.get(nome)) this.recarregar(nome);
    }
  }

  iniciarMonitoramento() {
    const porArquivo = new Map(Object.entries(definicoes).map(([nome, d]) => [d.arquivo, nome]));
    try {
      this.watcher = fs.watch(this.dir, (_evento, arquivo) => {
        const nome = arquivo && porArquivo.get(String(arquivo));
        if (nome) this.agendarRecarga(nome);
      });
      this.watcher.on('error', (e) => this.log.warn('Monitor de arquivos falhou; sigo só com a verificação periódica.', e.message));
    } catch (e) {
      this.log.warn('Não consegui monitorar a pasta de bancos; sigo só com a verificação periódica.', e.message);
    }
    // Reserva: alguns hosts não notificam mudanças de arquivo.
    this.timer = setInterval(() => this.verificarMudancas(), this.intervaloVerificacaoMs);
    this.timer.unref?.();
  }

  parar() {
    this.watcher?.close();
    clearInterval(this.timer);
    for (const t of this.pendentes.values()) clearTimeout(t);
    this.pendentes.clear();
  }

  get(nome) {
    if (!this.dados.has(nome)) throw new Error(`Banco desconhecido: ${nome}`);
    return this.dados.get(nome);
  }

  /** Resolve "banco" ou "banco.secao" para a lista de entradas correspondente. */
  _resolverLista(chave) {
    const [nome, secao] = String(chave).split('.');
    const dados = this.get(nome);
    const lista = secao ? dados?.[secao] : dados;
    if (!Array.isArray(lista) || !lista.length) {
      throw new Error(`Banco ou seção inválida para sorteio: ${chave}`);
    }
    return lista;
  }

  /** Sorteia uma entrada evitando repetir as 2 últimas escolhas daquele banco/seção. */
  sortear(chave, rnd = Math.random) {
    const lista = this._resolverLista(chave);
    const ultimas = this.historico.get(chave) ?? [];
    const escolhida = sortearSemRepetir(lista, ultimas, rnd);
    this.historico.set(chave, [...ultimas, escolhida].slice(-2));
    return escolhida;
  }
}

module.exports = { Bancos, definicoes, parseBlocos, parseSecoes, parseLinhas, LIMITE_DISCORD };
