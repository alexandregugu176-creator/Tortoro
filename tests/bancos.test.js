'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Bancos, parseBlocos, parseSecoes } = require('../src/bancos');
const { ROOT, pastaTemp, silencioso, bancosReais } = require('./helpers');

test('os nove bancos reais têm as contagens do relatório', () => {
  const b = bancosReais();
  assert.equal(b.get('estilos_musicais').length, 28);
  assert.equal(b.get('fun_facts').length, 17);
  assert.equal(b.get('musicas').length, 31);
  assert.equal(b.get('xingamentos').length, 21);
  assert.equal(b.get('elogios').length, 14);
  assert.equal(b.get('bomdia').length, 24);
  assert.equal(b.get('msozinho').length, 15);
  assert.equal(b.get('modelos').elogios.length, 5);
  assert.equal(b.get('modelos').xingamentos.length, 5);
  const p = b.get('p_chaves');
  assert.deepEqual([p.perguntas.length, p.amor.length, p.afirmacoes.length], [16, 6, 23]);
});

test('bomdia: as três primeiras linhas formam uma única mensagem', () => {
  const [primeira] = bancosReais().get('bomdia');
  assert.equal(primeira.split('\n').length, 3);
  assert.match(primeira, /^Bom dia! Vamo levantar/);
  assert.match(primeira, /vontade de Deus!$/);
});

test('letra: mantém quebras de linha e o autor no final', () => {
  const m = bancosReais().get('musicas').find((x) => x.endsWith('- Murisco'));
  assert.equal(m.split('\n').length, 7);
});

test('parseBlocos: linhas seguidas são uma entrada; espaços no fim e linhas vazias extras não geram entradas', () => {
  assert.deepEqual(parseBlocos('a\nb   \r\n\r\n\r\n   \r\nc\r\n\r\n\r\n'), ['a\nb', 'c']);
  assert.deepEqual(parseBlocos('﻿um\n\ndois'), ['um', 'dois']);
});

test('parseSecoes: cabeçalho colado na primeira entrada não vira entrada', () => {
  const r = parseSecoes('Elogios:\nA @usuario {elogio}\n\nB\nXingamentos:\nC', { elogios: 'e', xingamentos: 'x' });
  assert.deepEqual(r, { e: ['A @usuario {elogio}', 'B'], x: ['C'] });
});

test('parseSecoes: conteúdo antes do primeiro cabeçalho é erro', () => {
  assert.throws(() => parseSecoes('solto\nElogios:\nA', { elogios: 'e' }), /antes do primeiro cabeçalho/);
});

function copiarBancos() {
  const dir = pastaTemp('bancos-');
  for (const f of fs.readdirSync(path.join(ROOT, 'bancos'))) fs.copyFileSync(path.join(ROOT, 'bancos', f), path.join(dir, f));
  return dir;
}

test('recarga válida troca só o banco alterado', () => {
  const dir = copiarBancos();
  const b = new Bancos({ dir, log: silencioso });
  b.carregarTudo();
  const antesFF = b.get('fun_facts');
  fs.writeFileSync(path.join(dir, 'estilos_musicais.txt'), 'Forró\n\nXote\n');
  assert.equal(b.recarregar('estilos_musicais'), true);
  assert.deepEqual(b.get('estilos_musicais'), ['Forró', 'Xote']);
  assert.equal(b.get('fun_facts'), antesFF);
});

test('edição inválida mantém a última versão válida', () => {
  const dir = copiarBancos();
  const erros = [];
  const b = new Bancos({ dir, log: { ...silencioso, error: (m) => erros.push(m) } });
  b.carregarTudo();
  const antes = b.get('modelos');

  // modelo de elogio sem {elogio}
  fs.writeFileSync(path.join(dir, 'modelos.txt'), 'Elogios:\n@usuario é lindo\n\nXingamentos:\n@usuario seu {xingamento}\n');
  assert.equal(b.recarregar('modelos'), false);
  assert.equal(b.get('modelos'), antes);

  // bomdia com uma mensagem só
  fs.writeFileSync(path.join(dir, 'bomdia.txt'), 'Bom dia\n');
  assert.equal(b.recarregar('bomdia'), false);
  assert.equal(b.get('bomdia').length, 24);

  // arquivo vazio
  fs.writeFileSync(path.join(dir, 'elogios.txt'), '\n\n');
  assert.equal(b.recarregar('elogios'), false);
  assert.equal(b.get('elogios').length, 14);
  assert.equal(erros.length, 3);
});

test('verificarMudancas (reserva do monitor) detecta edição sem depender do fs.watch', async () => {
  const dir = copiarBancos();
  const b = new Bancos({ dir, log: silencioso });
  b.carregarTudo();
  await new Promise((r) => setTimeout(r, 20));
  fs.writeFileSync(path.join(dir, 'fun_facts.txt'), 'Só um fato novo\n');
  b.verificarMudancas();
  assert.deepEqual(b.get('fun_facts'), ['Só um fato novo']);
});

test('carga inicial com banco inválido falha e diz qual arquivo', () => {
  const dir = copiarBancos();
  fs.writeFileSync(path.join(dir, 'p_chaves.txt'), 'Perguntas:\nSim.\n');
  const b = new Bancos({ dir, log: silencioso });
  assert.throws(() => b.carregarTudo(), /p_chaves\.txt/);
});

test('monitor de arquivos recarrega sozinho ao salvar', async () => {
  const dir = copiarBancos();
  const b = new Bancos({ dir, log: silencioso, atrasoRecargaMs: 20, intervaloVerificacaoMs: 60_000 });
  b.carregarTudo();
  b.iniciarMonitoramento();
  try {
    fs.writeFileSync(path.join(dir, 'estilos_musicais.txt'), 'Axé\n');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(b.get('estilos_musicais'), ['Axé']);
  } finally {
    b.parar();
  }
});

test('bancos.sortear não repete as duas últimas escolhas de cada banco ou seção', () => {
  const dir = copiarBancos();
  fs.writeFileSync(path.join(dir, 'estilos_musicais.txt'), 'A\n\nB\n\nC\n');
  fs.writeFileSync(path.join(dir, 'fun_facts.txt'), 'X\n\nY\n');
  const b = new Bancos({ dir, log: silencioso });
  b.carregarTudo();

  // Com 3 itens e rnd=0, nunca repete os 2 anteriores: A -> B -> C -> A -> B -> C
  const seq3 = Array.from({ length: 6 }, () => b.sortear('estilos_musicais', () => 0));
  assert.deepEqual(seq3, ['A', 'B', 'C', 'A', 'B', 'C']);

  // Com 2 itens, relaxa para não travar e evita repetir o mais recente: X -> Y -> X -> Y
  const seq2 = Array.from({ length: 4 }, () => b.sortear('fun_facts', () => 0));
  assert.deepEqual(seq2, ['X', 'Y', 'X', 'Y']);

  // Seções independentes (ex.: p_chaves.perguntas e p_chaves.afirmacoes)
  const p1 = b.sortear('p_chaves.perguntas', () => 0);
  const p2 = b.sortear('p_chaves.perguntas', () => 0);
  const p3 = b.sortear('p_chaves.perguntas', () => 0);
  assert.equal(new Set([p1, p2, p3]).size, 3);
});
