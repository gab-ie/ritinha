function weightedSum(digits, weights) {
    return weights.reduce((sum, weight, index) => sum + Number(digits[index]) * weight, 0);
}

function modulo11Digit(sum) {
    const digit = 11 - sum % 11;
    return digit >= 10 ? 0 : digit;
}

function verifyCpf(cpf) {
    if (!/^[0-9]{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
    return [9, 10].every(length => {
        const weights = Array.from({ length }, (_, index) => length + 1 - index);
        return modulo11Digit(weightedSum(cpf, weights)) === Number(cpf[length]);
    });
}

function verifyCns(cns) {
    if (!/^[12789][0-9]{14}$/.test(cns) || /^(\d)\1{14}$/.test(cns)) return false;
    const weights = Array.from({ length: 15 }, (_, index) => 15 - index);
    if (/^[789]/.test(cns)) return weightedSum(cns, weights) % 11 === 0;
    const sum = weightedSum(cns, weights.slice(0, 11));
    const digit = (11 - sum % 11) % 11;
    const suffix = digit === 10 ? '001' + (11 - (sum + 2) % 11) : '000' + digit;
    return cns.endsWith(suffix);
}

function verifyDnv(dnv) {
    // Três gerações documentadas no manual do SIRC, anexo IX.
    if (/^[0-9]{8}$/.test(dnv)) return Number(dnv) > 0 && Number(dnv) <= 43700000;
    if (!/^[0-9]{11}$/.test(dnv)) return false;
    const serial = Number(dnv.slice(2, 10));
    if (dnv.startsWith('00') && serial > 43700000 && serial <= 48101000) {
        return Number(dnv[10]) === serial % 11 % 10;
    }
    return dnv.startsWith('30') && serial > 48101000
        && Number(dnv[10]) === modulo11Digit(weightedSum(dnv, [3, 2, 9, 8, 7, 6, 5, 4, 3, 2]));
}

module.exports = { verifyCpf, verifyCns, verifyDnv };
