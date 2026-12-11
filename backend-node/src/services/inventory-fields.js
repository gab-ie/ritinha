const { AttendanceError, acceptFields, uuid } = require('./attendances');

const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const statuses = ['ativo', 'inativo'];
const categories = ['medicamento', 'insumo', 'material'];
const countUnits = ['un', 'cx', 'pct', 'fr', 'amp'];
const units = [...countUnits, 'kg', 'g', 'l', 'ml', 'm'];
const stockControls = ['nenhum', 'lote', 'validade', 'lote_validade'];

function invalid(message) {
    throw new AttendanceError(422, 'INVALID_INVENTORY_DATA', message);
}

function text(value, max, label, required = false) {
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (!required && (trimmed === null || trimmed === '')) return null;
    if (typeof trimmed !== 'string' || !trimmed || !trimmed.isWellFormed()
        || [...trimmed].length > max || /[\p{Cc}\u2028\u2029]/u.test(trimmed)) {
        invalid(`Informe ${label} com até ${max} caracteres válidos.`);
    }
    return trimmed;
}

function choice(value, values, label) {
    if (!values.includes(value)) invalid(`Selecione ${label} da lista.`);
    return value;
}

function checkDigit(base) {
    const sum = [...base].reduce((total, char, index) =>
        total + (char.charCodeAt(0) - 48) * (2 + (base.length - 1 - index) % 8), 0);
    const remainder = sum % 11;
    return remainder < 2 ? '0' : String(11 - remainder);
}

function cnpj(value) {
    const input = text(value, 18, 'o CNPJ', true);
    if (!/^(?:[A-Za-z0-9]{12}\d{2}|[A-Za-z0-9]{2}\.[A-Za-z0-9]{3}\.[A-Za-z0-9]{3}\/[A-Za-z0-9]{4}-\d{2})$/.test(input)) {
        invalid('Informe um CNPJ numérico ou alfanumérico com 14 posições.');
    }
    const canonical = input.replace(/[./-]/g, '').toUpperCase();
    const base = canonical.slice(0, 12);
    const first = checkDigit(base);
    if (/^(\d)\1{13}$/.test(canonical) || canonical !== base + first + checkDigit(base + first)) {
        invalid('Confira os dígitos verificadores do CNPJ.');
    }
    return canonical;
}

function phone(value) {
    const input = text(value, 15, 'o telefone');
    if (input === null) return null;
    const match = /^(?:\(([1-9]\d)\) ?|([1-9]\d) ?)([2-5]\d{3}|9\d{4})-?(\d{4})$/.exec(input);
    if (!match) invalid('Informe um telefone brasileiro com DDD, fixo ou celular.');
    return (match[1] ?? match[2]) + match[3] + match[4];
}

function email(value) {
    const input = text(value, 254, 'o e-mail');
    if (input === null) return null;
    const [local, domain, extra] = input.split('@');
    if (extra !== undefined || !domain || local.length > 64
        || !/^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+)*$/i.test(local)
        || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)) {
        invalid('Informe um e-mail válido.');
    }
    return local + '@' + domain.toLowerCase();
}

function postalCode(value) {
    const input = text(value, 9, 'o CEP');
    if (input === null) return null;
    if (!/^\d{5}-?\d{3}$/.test(input)) invalid('Informe um CEP com oito dígitos.');
    return input.replace('-', '');
}

function code(value) {
    const input = text(value, 32, 'o código interno', true);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(input)) {
        invalid('Use letras sem acento, números, pontos, hífens ou sublinhados no código interno.');
    }
    return input.toUpperCase();
}

function minimum(value) {
    const input = text(value, 13, 'o estoque mínimo');
    if (input === null) return null;
    const decimal = exactDecimal(input);
    if (decimal === null) {
        invalid('Informe um estoque mínimo não negativo, com até nove dígitos inteiros e três casas decimais.');
    }
    return decimal;
}

function exactDecimal(input) {
    if (typeof input !== 'string' || !/^\d{1,9}(?:\.\d{1,3})?$/.test(input)) return null;
    const [integer, fraction] = input.split('.');
    const whole = integer.replace(/^0+(?=\d)/, '');
    const decimal = fraction?.replace(/0+$/, '');
    return decimal ? whole + '.' + decimal : whole;
}

function validateMinimum(unit, minimumValue) {
    if (countUnits.includes(unit) && minimumValue?.includes('.')) {
        invalid('A unidade selecionada exige um estoque mínimo inteiro.');
    }
}

const supplierFields = {
    razaoSocial: value => text(value, 160, 'a razão social', true),
    nomeFantasia: value => text(value, 160, 'o nome fantasia'),
    cnpj, telefone: phone, email, cep: postalCode,
    logradouro: value => text(value, 160, 'o logradouro'),
    numero: value => text(value, 20, 'o número'),
    complemento: value => text(value, 100, 'o complemento'),
    bairro: value => text(value, 100, 'o bairro'),
    municipio: value => text(value, 100, 'o município'),
    uf(value) {
        const input = text(value, 2, 'a UF');
        return input === null ? null : choice(input.toUpperCase(), states, 'uma UF');
    },
    situacao: value => choice(value, statuses, 'uma situação')
};
const itemFields = {
    codigoInterno: code,
    nome: value => text(value, 160, 'o nome do item', true),
    descricao: value => text(value, 500, 'a descrição'),
    categoria: value => choice(value, categories, 'uma categoria'),
    unidade: value => choice(value, units, 'uma unidade de medida'),
    estoqueMinimo: minimum,
    controleLoteValidade: value => choice(value, stockControls, 'um controle de lote ou validade'),
    situacao: supplierFields.situacao
};

const catalogs = {
    suppliers: {
        table: 'suppliers', permission: 'fornecedores', auditId: 'supplier_id',
        fields: supplierFields, required: ['razaoSocial', 'cnpj'], defaults: { situacao: 'ativo' },
        list: ['razaoSocial', 'nomeFantasia', 'cnpj', 'municipio', 'uf', 'telefone', 'email', 'situacao'],
        search: ['razao_social', 'nome_fantasia'], filters: ['situacao', 'uf', 'municipio'],
        duplicate: 'suppliers_cnpj_key', duplicateMessage: 'Este CNPJ já está cadastrado.'
    },
    stockItems: {
        table: 'stock_items', permission: 'estoque.itens', auditId: 'stock_item_id',
        fields: itemFields, required: ['codigoInterno', 'nome', 'categoria', 'unidade'],
        defaults: { situacao: 'ativo', controleLoteValidade: 'nenhum' }, immutable: 'codigoInterno',
        list: ['nome', 'codigoInterno', 'categoria', 'unidade', 'estoqueMinimo', 'situacao', 'controleLoteValidade'],
        search: ['nome', 'codigo_interno'], filters: ['situacao', 'categoria', 'unidade'],
        duplicate: 'stock_items_codigo_interno_key', duplicateMessage: 'Este código interno já está cadastrado.'
    }
};

function validateId(value, label) {
    if (typeof value !== 'string' || !uuid.test(value)) {
        throw new AttendanceError(400, 'INVALID_INVENTORY_ID', `${label} inválido(a).`);
    }
    return value.toLowerCase();
}

function registrationData(catalog, input, creating) {
    const editable = Object.keys(catalog.fields).filter(field => creating || field !== catalog.immutable);
    acceptFields(input, creating ? editable : [...editable, 'expectedRevision'], 'INVENTORY_FIELDS_NOT_ALLOWED');
    const expectedRevision = creating ? undefined : validateId(input.expectedRevision, 'Versão do cadastro');
    const data = creating ? { ...catalog.defaults } : {};
    for (const field of editable) {
        if (Object.hasOwn(input, field) || (creating && catalog.required.includes(field))) {
            data[field] = catalog.fields[field](input[field]);
        }
    }
    if (!Object.keys(data).length) invalid('Informe os campos que deseja alterar.');
    return { expectedRevision, data };
}

module.exports = { catalogs, registrationData, validateId, validateMinimum, exactDecimal, countUnits, text };
