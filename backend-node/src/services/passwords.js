const argon2 = require('argon2');

const options = Object.freeze({
    type: argon2.argon2id, version: 19, memoryCost: 19456, timeCost: 2, parallelism: 1, hashLength: 32
});
const prefix = `$argon2id$v=${options.version}$m=${options.memoryCost},t=${options.timeCost},p=${options.parallelism}$`;

class PasswordError extends Error {}

function validPassword(password) {
    if (typeof password !== 'string' || password.length > 256 || !password.isWellFormed()) return false;
    const length = [...password].length;
    return length >= 15 && length <= 128;
}

function isSupportedHash(encoded) {
    // Salt de 16 bytes e resultado de 32 bytes em base64 sem padding, com os bits finais não usados em zero.
    return typeof encoded === 'string' && encoded.length === prefix.length + 66 && encoded.startsWith(prefix)
        && /^[A-Za-z0-9+/]{21}[AQgw]\$[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$/.test(encoded.slice(prefix.length));
}

async function hashPassword(password) {
    if (!validPassword(password)) throw new PasswordError('A senha deve conter de 15 a 128 caracteres Unicode válidos.');
    try {
        return await argon2.hash(password, options);
    } catch {
        throw new PasswordError('Não foi possível proteger a senha.');
    }
}

async function verifyPassword(encoded, password) {
    if (!validPassword(password) || !isSupportedHash(encoded)) return false;
    try {
        return await argon2.verify(encoded, password);
    } catch {
        return false;
    }
}

module.exports = { hashPassword, verifyPassword, isSupportedHash, PasswordError };
