'use strict';

const fs = require('node:fs');
const { UserError } = require('../util/errors');
const { log: logPadrao } = require('../util/log');

const MSG_SAIDA = 'Fiquei sozinho por aqui… vou indo embora, tchauzinho~ (｡•́︿•̀｡)';

/**
 * Controla a conexão de voz e a reprodução. Sem fila: se algo já está tocando (ou entrando na call),
 * o novo pedido é recusado sem interromper o áudio atual.
 * `lib` é o módulo @discordjs/voice (injetável para testes).
 */
class VoiceManager {
  constructor({ sons, lib, idleMs = 2 * 60 * 1000, limiteTocarMs = 45_000, log = logPadrao }) {
    this.sons = sons;
    this.lib = lib ?? require('@discordjs/voice');
    this.idleMs = idleMs;
    this.limiteTocarMs = limiteTocarMs;
    this.log = log;
    this.conexao = null;
    this.canalId = null;
    this.player = null;
    this.ocupado = false;
    this.tocando = null; // nome do som em reprodução
    this.timerIdle = null;
    this.canalTexto = null; // canal de texto do último pedido reproduzido
  }

  get tocandoAgora() {
    return this.tocando;
  }

  estaNaCall() {
    return Boolean(this.conexao);
  }

  canalDeVozId() {
    return this.canalId;
  }

  limparTimer() {
    clearTimeout(this.timerIdle);
    this.timerIdle = null;
  }

  /** Interrompe o som atual sem sair do canal de voz. */
  pararSom() {
    if (!this.ocupado && !this.tocando) return false;
    try {
      this.player?.stop(true);
    } catch {
      /* já parado */
    }
    return true;
  }

  /** Solta a conexão e zera o estado. */
  sair() {
    this.limparTimer();
    const conexao = this.conexao;
    this.conexao = null;
    this.canalId = null;
    try {
      this.player?.stop(true);
    } catch {
      /* já parado */
    }
    try {
      if (conexao && conexao.state.status !== this.lib.VoiceConnectionStatus.Destroyed) conexao.destroy();
    } catch {
      /* já destruída */
    }
  }

  async garantirConexao(guild, canal) {
    const { joinVoiceChannel, entersState, VoiceConnectionStatus } = this.lib;
    if (
      this.conexao &&
      this.canalId === canal.id &&
      this.conexao.state.status !== VoiceConnectionStatus.Destroyed &&
      this.conexao.state.status !== VoiceConnectionStatus.Disconnected
    ) {
      return this.conexao;
    }
    if (this.conexao) this.sair();

    const conexao = joinVoiceChannel({
      channelId: canal.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
    });
    this.conexao = conexao;
    this.canalId = canal.id;

    conexao.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Foi movido de canal ou está reconectando: dá um tempo antes de desistir.
        await Promise.race([
          entersState(conexao, VoiceConnectionStatus.Signalling, 5_000),
          entersState(conexao, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        if (conexao.state.status !== VoiceConnectionStatus.Destroyed) conexao.destroy();
      }
    });
    conexao.on(VoiceConnectionStatus.Destroyed, () => {
      if (this.conexao === conexao) {
        this.conexao = null;
        this.canalId = null;
        this.limparTimer();
        try {
          this.player?.stop(true); // libera quem estiver esperando o som terminar
        } catch {
          /* ignora */
        }
      }
    });

    try {
      await entersState(conexao, VoiceConnectionStatus.Ready, 20_000);
    } catch {
      if (this.conexao === conexao) this.sair();
      throw new UserError('Aww, não consegui entrar na sua call~ Confira se tenho permissão de conectar e falar nela, tá bom? (｡•́︿•̀｡)');
    }
    return conexao;
  }

  garantirPlayer() {
    if (!this.player) {
      this.player = this.lib.createAudioPlayer();
      this.player.on('error', (e) => this.log.error('Erro no player de áudio:', e));
    }
    return this.player;
  }

  /**
   * @param guild      guilda onde tocar
   * @param canalVoz   canal de voz de quem pediu
   * @param nome       nome do som
   * @param canalTexto canal de texto do pedido (usado no aviso de saída)
   */
  async tocar({ guild, canalVoz, nome, canalTexto }) {
    const { AudioPlayerStatus, StreamType, createAudioResource } = this.lib;
    if (this.ocupado) throw new UserError('Já estou tocando um som agora, nya~! Espera ele acabar e pede de novo~ ♪');
    const caminho = this.sons.caminho(nome);
    if (!caminho || !fs.existsSync(caminho)) throw new UserError(`Aww, não encontrei o som "${nome}"~ (｡•́︿•̀｡)`);
    if (canalVoz.joinable === false) throw new UserError('Não consigo entrar nesse canal de voz (sem permissão ou lotado), poxa~ (｡•́︿•̀｡)');
    if (canalVoz.speakable === false) throw new UserError('Não tenho permissão de falar nesse canal de voz, nya~ (｡•́︿•̀｡)');

    this.ocupado = true;
    this.limparTimer();
    try {
      const conexao = await this.garantirConexao(guild, canalVoz);
      const player = this.garantirPlayer();
      conexao.subscribe(player);

      const ogg = caminho.endsWith('.ogg');
      const fluxo = fs.createReadStream(caminho);
      fluxo.on('error', (e) => this.log.error('Erro lendo o arquivo de som:', e));
      const recurso = createAudioResource(fluxo, { inputType: ogg ? StreamType.OggOpus : StreamType.Arbitrary });

      this.tocando = nome;
      this.canalTexto = canalTexto ?? this.canalTexto;

      let falhou = false;
      const terminou = new Promise((resolve) => {
        const aoMudar = (antigo, novo) => {
          if (novo.status === AudioPlayerStatus.Idle && antigo.status !== AudioPlayerStatus.Idle) fim();
        };
        const aoErro = () => {
          falhou = true;
        };
        const limite = setTimeout(() => {
          falhou = true;
          try {
            player.stop(true);
          } catch {
            /* ignora */
          }
          fim();
        }, this.limiteTocarMs);
        const fim = () => {
          clearTimeout(limite);
          player.off('stateChange', aoMudar);
          player.off('error', aoErro);
          resolve();
        };
        player.on('stateChange', aoMudar);
        player.on('error', aoErro);
      });
      player.play(recurso);
      await terminou;
      fluxo.destroy();
      if (falhou) throw new UserError('Aww, não consegui tocar esse som~ (｡•́︿•̀｡)');
    } finally {
      this.tocando = null;
      this.ocupado = false;
      if (this.conexao) this.iniciarTimerIdle();
    }
  }

  iniciarTimerIdle() {
    this.limparTimer();
    this.timerIdle = setTimeout(() => {
      this.timerIdle = null;
      if (this.ocupado || !this.conexao) return;
      const canal = this.canalTexto;
      this.sair();
      Promise.resolve(canal?.send?.({ content: MSG_SAIDA, allowedMentions: { parse: [] } })).catch((e) =>
        this.log.warn('Não consegui avisar a saída por inatividade:', e?.message),
      );
    }, this.idleMs);
    this.timerIdle.unref?.();
  }
}

module.exports = { VoiceManager, MSG_SAIDA };
