'use strict';

function ts() {
    return new Date().toISOString();
}

function formatar(args) {
    return args.map((a) => (a instanceof Error ? a.stack || a.message : a));
}

const log = {
    info: (...a) => console.log(ts(), '[info]', ...formatar(a)),
    warn: (...a) => console.warn(ts(), '[aviso]', ...formatar(a)),
    error: (...a) => console.error(ts(), '[erro]', ...formatar(a)),
};

module.exports = { log };

