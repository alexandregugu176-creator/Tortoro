'use strict';

/** Erro cuja mensagem é segura e pensada para ser mostrada a quem usou o comando. */
class UserError extends Error {
    constructor(message) {
        super(message);
        this.name = 'UserError';
    }
}

module.exports = { UserError };

