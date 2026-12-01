'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Aniversarios, parseDDMM, chaveData } = require('../src/aniversario');
const { pastaTemp, configDeTeste, silencioso } = require('./helpers');

function montarAniversarios(extras = {}) {
  const dados = pastaTemp('aniv-');
  const config = configDeTeste(dados);
  fs.mkdirSync(config.caminhos.dados, { recursive: true });
  const enviados = [];
  const canal = {
    isTextBased: () => true,
    send: async (o) => enviados.push(o),
  };
  const client = {
    channels: { fetch: async () => canal },
  };
  const aniv = new Aniversarios({ config, client, log: silencioso, ...extras });
  return { aniv, enviados, config };
}

/* ---------- parseDDMM ---------- */

test('parseDDMM: datas válidas', () => {
  assert.deepEqual(parseDDMM('25/12'), { dia: 25, mes: 12 });
  assert.deepEqual(parseDDMM('1/1'), { dia: 1, mes: 1 });
  assert.deepEqual(parseDDMM('29/02'), { dia: 29, mes: 2 });
  assert.deepEqual(parseDDMM('15-06'), { dia: 15, mes: 6 });
});

test('parseDDMM: datas inválidas', () => {
  assert.equal(parseDDMM('32/01'), null);
  assert.equal(parseDDMM('00/01'), null);
  assert.equal(parseDDMM('15/13'), null);
  assert.equal(parseDDMM('15/00'), null);
  assert.equal(parseDDMM('30/02'), null);
  assert.equal(parseDDMM('abc'), null);
  assert.equal(parseDDMM(''), null);
});

test('chaveData: formata com zero-padding', () => {
  assert.equal(chaveData(5, 3), '03-05');
  assert.equal(chaveData(25, 12), '12-25');
});

/* ---------- Aniversarios ---------- */

test('registrar e consultar aniversário', () => {
  const { aniv } = montarAniversarios();
  aniv.registrar('111', 25, 12);
  assert.deepEqual(aniv.consultar('111'), { dia: 25, mes: 12 });
  assert.equal(aniv.consultar('222'), null);
});

test('atualizar aniversário existente', () => {
  const { aniv } = montarAniversarios();
  aniv.registrar('111', 25, 12);
  aniv.registrar('111', 1, 1);
  assert.deepEqual(aniv.consultar('111'), { dia: 1, mes: 1 });
});

test('remover aniversário', () => {
  const { aniv } = montarAniversarios();
  aniv.registrar('111', 25, 12);
  aniv.remover('111');
  assert.equal(aniv.consultar('111'), null);
});

test('aniversariantesDe retorna ids corretos', () => {
  const { aniv } = montarAniversarios();
  aniv.registrar('111', 25, 12);
  aniv.registrar('222', 25, 12);
  aniv.registrar('333', 26, 12);
  assert.deepEqual(aniv.aniversariantesDe(25, 12).sort(), ['111', '222']);
  assert.deepEqual(aniv.aniversariantesDe(26, 12), ['333']);
  assert.deepEqual(aniv.aniversariantesDe(1, 1), []);
});

test('verificarEEnviar envia parabéns para aniversariantes e marca no estado', async () => {
  const { aniv, enviados, config } = montarAniversarios();
  aniv.registrar('111', 28, 11);
  aniv.registrar('222', 28, 11);

  const felicitados = await aniv.verificarEEnviar('2026-11-28', 28, 11, 6);
  assert.deepEqual(felicitados.sort(), ['111', '222']);
  assert.equal(enviados.length, 2);
  assert.match(enviados[0].content, /Feliz aniversário/);
  assert.match(enviados[0].content, /<@111>/);
  assert.deepEqual(enviados[0].allowedMentions.users, ['111']);
  assert.match(enviados[1].content, /<@222>/);

  const estado = JSON.parse(fs.readFileSync(config.caminhos.estado, 'utf8'));
  assert.equal(estado.aniversariosDia, '2026-11-28');
  assert.deepEqual(estado.aniversariosEnviados.sort(), ['111', '222']);
});

test('verificarEEnviar não reenvia no mesmo dia, mas felicita novo cadastro feito no mesmo dia', async () => {
  const { aniv, enviados } = montarAniversarios();
  aniv.registrar('111', 28, 11);

  await aniv.verificarEEnviar('2026-11-28', 28, 11, 6);
  assert.equal(enviados.length, 1);

  // Segunda verificação no mesmo dia: não reenvia para 111
  await aniv.verificarEEnviar('2026-11-28', 28, 11, 10);
  assert.equal(enviados.length, 1);

  // Novo aniversariante cadastrado após as 6h do mesmo dia
  aniv.registrar('222', 28, 11);
  const novos = await aniv.verificarEEnviar('2026-11-28', 28, 11, 11);
  assert.deepEqual(novos, ['222']);
  assert.equal(enviados.length, 2);
});

test('verificarEEnviar não envia antes das 6h', async () => {
  const { aniv, enviados } = montarAniversarios();
  aniv.registrar('111', 28, 11);

  const felicitados = await aniv.verificarEEnviar('2026-11-28', 28, 11, 5);
  assert.deepEqual(felicitados, []);
  assert.equal(enviados.length, 0);
});

test('verificarEEnviar sem aniversariantes não envia nem escreve estado à toa', async () => {
  const { aniv, enviados, config } = montarAniversarios();
  const felicitados = await aniv.verificarEEnviar('2026-11-28', 28, 11, 8);
  assert.deepEqual(felicitados, []);
  assert.equal(enviados.length, 0);
  assert.equal(fs.existsSync(config.caminhos.estado), false);
});
