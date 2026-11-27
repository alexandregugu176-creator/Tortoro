'use strict';

/**
 * Limites de uso guardados em memória (zeram se o bot reiniciar, como combinado).
 * `reservar` verifica todas as regras antes de gastar qualquer uma, e devolve `liberar`
 * para desfazer a reserva se a ação falhar (ex.: DM fechada).
 */
class Cooldowns {
  constructor(agora = () => Date.now()) {
    this.agora = agora;
    this.ate = new Map(); // chave -> instante em que libera
  }

  limpar() {
    const t = this.agora();
    for (const [k, v] of this.ate) if (v <= t) this.ate.delete(k);
  }

  /** @param regras [{ chave, ms, rotulo }] */
  reservar(regras) {
    this.limpar();
    const t = this.agora();
    let pior = null;
    for (const r of regras) {
      const libera = this.ate.get(r.chave);
      if (libera && libera > t && (!pior || libera - t > pior.restanteMs)) {
        pior = { restanteMs: libera - t, rotulo: r.rotulo };
      }
    }
    if (pior) return { ok: false, restanteMs: pior.restanteMs, rotulo: pior.rotulo };

    const anteriores = regras.map((r) => [r.chave, this.ate.get(r.chave)]);
    const marcadas = regras.map((r) => [r.chave, t + r.ms]);
    for (const [chave, libera] of marcadas) this.ate.set(chave, libera);
    return {
      ok: true,
      liberar: () => {
        for (const [chave, anterior] of anteriores) {
          // só desfaz se ninguém reservou por cima desde então
          if (this.ate.get(chave) === marcadas.find(([c]) => c === chave)[1]) {
            if (anterior === undefined) this.ate.delete(chave);
            else this.ate.set(chave, anterior);
          }
        }
      },
    };
  }
}

module.exports = { Cooldowns };
