'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { gravarJson, lerJson } = require('../util/atomic');
const { UserError } = require('../util/errors');
const { baixarArquivo } = require('./download');
const { prepararSom } = require('./media');
const { log: logPadrao } = require('../util/log');

const PADRAO_NOME = /^[a-z0-9][a-z0-9-]{0,31}$/;

function normalizarNome(texto) {
  return String(texto ?? '').trim().toLowerCase();
}

/** Fila simples: uma operação de escrita por vez (evita estourar o limite ou duplicar nome). */
class Trava {
  constructor() {
    this.fila = Promise.resolve();
  }
  executar(fn) {
    const r = this.fila.then(fn, fn);
    this.fila = r.catch(() => {});
    return r;
  }
}

class SonsStore {
  /**
   * @param nomesReservados nomes de comandos fixos, que nenhum som pode ter
   */
  constructor({ config, nomesReservados, settings = null, log = logPadrao, baixar = baixarArquivo, preparar = prepararSom, opcoesDownload = {} }) {
    this.config = config;
    this.reservados = new Set(nomesReservados);
    this.settings = settings;
    this.log = log;
    this.baixar = baixar;
    this.preparar = preparar;
    this.opcoesDownload = opcoesDownload;
    this.trava = new Trava();
    this.sons = new Map();
  }

  maxSons() {
    const custom = Number(this.settings?.get?.()?.geral?.maxSons);
    return Number.isInteger(custom) && custom >= 1 ? custom : this.config.limites.MAX_SONS;
  }

  iniciar() {
    const { sons, tmp, indiceSons } = this.config.caminhos;
    fs.mkdirSync(sons, { recursive: true });
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });

    let indice = {};
    try {
      indice = lerJson(indiceSons, {});
    } catch (e) {
      this.log.error('sons.json está corrompido; começando sem sons. Arquivo guardado como sons.json.corrompido.', e.message);
      try {
        fs.renameSync(indiceSons, `${indiceSons}.corrompido`);
      } catch {
        /* melhor esforço */
      }
    }
    let alterou = false;
    for (const [nome, info] of Object.entries(indice)) {
      if (!PADRAO_NOME.test(nome) || !info?.arquivo || !fs.existsSync(path.join(sons, info.arquivo))) {
        this.log.warn(`Som "${nome}" no índice sem arquivo ou com nome inválido; ignorando.`);
        alterou = true;
        continue;
      }
      this.sons.set(nome, info);
    }
    if (alterou) this.salvarIndice();
  }

  salvarIndice() {
    gravarJson(this.config.caminhos.indiceSons, Object.fromEntries(this.sons));
  }

  lista() {
    return [...this.sons.keys()].sort();
  }
  tem(nome) {
    return this.sons.has(normalizarNome(nome));
  }
  obter(nome) {
    return this.sons.get(normalizarNome(nome));
  }
  caminho(nome) {
    const info = this.obter(nome);
    return info ? path.join(this.config.caminhos.sons, info.arquivo) : null;
  }

  validarNome(brutoNome) {
    const nome = normalizarNome(brutoNome);
    if (!nome) throw new UserError('Faltou o nome do som, nya~ (｡•́︿•̀｡)');
    if (!PADRAO_NOME.test(nome)) {
      throw new UserError('O nome do som só pode ter letras (sem acento), números e hífens, até 32 caracteres, e não pode começar com hífen, tá bom~?');
    }
    if (this.reservados.has(nome)) throw new UserError(`"${nome}" já é o nome de um comando do Totoro~! Escolha outro nome, nya~`);
    return nome;
  }

  verificarDisponibilidade(nome) {
    if (this.sons.has(nome)) throw new UserError(`Já existe um som chamado "${nome}"~! Escolha outro nome ou peça para remover o antigo, tá bom?`);
    const max = this.maxSons();
    if (this.sons.size >= max) {
      throw new UserError(`O soundboard já está cheinho (${max} sons)~ Remova um com ~remsom antes de adicionar outro, nya~`);
    }
  }

  /** Converte um arquivo temporário já no disco, salva em `sons/` e registra no índice. */
  async _finalizarAdicao({ nome, caminhoBruto, autorId, inicio = null, fim = null }) {
    const { limites, caminhos } = this.config;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const saidaBase = path.join(caminhos.tmp, `${id}-out`);
    let convertido = null;
    try {
      const r = await this.preparar(caminhoBruto, saidaBase, { maxSegundos: limites.MAX_SOM_SEGUNDOS, inicio, fim });
      convertido = r.arquivo;
      const nomeFinal = `${nome}.${r.extensao}`;
      fs.renameSync(r.arquivo, path.join(caminhos.sons, nomeFinal));
      convertido = null;
      const info = { arquivo: nomeFinal, duracao: r.duracao, autorId: autorId ?? null, adicionadoEm: new Date().toISOString() };
      this.sons.set(nome, info);
      try {
        this.salvarIndice();
      } catch (e) {
        this.sons.delete(nome);
        fs.rmSync(path.join(caminhos.sons, nomeFinal), { force: true });
        throw e;
      }
      return { nome, ...info };
    } finally {
      fs.rmSync(caminhoBruto, { force: true });
      if (convertido) fs.rmSync(convertido, { force: true });
    }
  }

  /**
   * @param origem { url } — link direto ou URL de anexo do Discord
   */
  async adicionar({ nome: nomeBruto, url, autorId, inicio = null, fim = null }) {
    const nome = this.validarNome(nomeBruto);
    this.verificarDisponibilidade(nome); // falha rápido, antes de baixar
    return this.trava.executar(async () => {
      this.verificarDisponibilidade(nome); // confirma já dentro da fila
      const { limites, caminhos } = this.config;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const bruto = path.join(caminhos.tmp, `${id}.bin`);
      try {
        await this.baixar(url, bruto, { maxBytes: limites.MAX_SOM_BYTES, ...this.opcoesDownload });
      } catch (e) {
        fs.rmSync(bruto, { force: true });
        throw e;
      }
      return this._finalizarAdicao({ nome, caminhoBruto: bruto, autorId, inicio, fim });
    });
  }

  /** Adiciona um som enviado diretamente em Buffer (ex.: upload pelo Dashboard). */
  async adicionarBuffer({ nome: nomeBruto, buffer, autorId, inicio = null, fim = null }) {
    const nome = this.validarNome(nomeBruto);
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new UserError('Envie um arquivo de áudio válido, nya~');
    }
    if (buffer.length > this.config.limites.MAX_SOM_BYTES) {
      throw new UserError('O arquivo passa do limite de 10 MB, nya~ (｡•́︿•̀｡)');
    }
    this.verificarDisponibilidade(nome);
    return this.trava.executar(async () => {
      this.verificarDisponibilidade(nome);
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const bruto = path.join(this.config.caminhos.tmp, `${id}.bin`);
      fs.writeFileSync(bruto, buffer);
      return this._finalizarAdicao({ nome, caminhoBruto: bruto, autorId, inicio, fim });
    });
  }

  async remover(nomeBruto) {
    const nome = normalizarNome(nomeBruto);
    if (!nome) throw new UserError('Faltou o nome do som, nya~ (｡•́︿•̀｡)');
    return this.trava.executar(async () => {
      const info = this.sons.get(nome);
      if (!info) throw new UserError(`Não existe um som chamado "${nome}", nya~`);
      this.sons.delete(nome);
      try {
        this.salvarIndice();
      } catch (e) {
        this.sons.set(nome, info);
        throw e;
      }
      fs.rmSync(path.join(this.config.caminhos.sons, info.arquivo), { force: true });
      return nome;
    });
  }
}

module.exports = { SonsStore, normalizarNome, PADRAO_NOME };
