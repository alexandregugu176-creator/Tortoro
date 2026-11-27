'use strict';

const texto = require('./texto');
const interacao = require('./interacao');
const sons = require('./sons');

const comandos = Object.freeze({
  ...texto.comandos,
  ...interacao.comandos,
  ...sons.comandos,
});

/** Nomes que nenhum som pode usar. */
const nomesReservados = Object.keys(comandos);

module.exports = { comandos, nomesReservados };
