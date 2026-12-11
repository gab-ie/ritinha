const assert = require('node:assert/strict');
const { test } = require('node:test');
const { hasPermission, permissions } = require('../src/config/permissions');

const expected = {
    recepcao: [
        'pacientes.identificacao.consultar', 'pacientes.cadastro.consultar', 'pacientes.cadastro.criar',
        'pacientes.cadastro.atualizar', 'atendimentos.administrativo.consultar', 'atendimentos.chegada.registrar',
        'atendimentos.administrativo.cancelar'
    ],
    enfermagem: [
        'pacientes.identificacao.consultar', 'triagens.fila.consultar', 'triagens.registro.consultar',
        'triagens.registro.criar', 'triagens.registro.atualizar', 'triagens.registro.finalizar', 'triagens.risco.classificar'
    ],
    medico: [
        'pacientes.identificacao.consultar', 'triagens.resumo.consultar', 'atendimentos.medico.fila.consultar',
        'atendimentos.medico.historico.consultar', 'atendimentos.medico.registro.consultar',
        'atendimentos.medico.registro.criar', 'atendimentos.medico.registro.atualizar', 'atendimentos.medico.registro.finalizar'
    ],
    admin: [
        'usuarios.consultar', 'usuarios.criar', 'usuarios.cadastro.atualizar',
        'usuarios.perfil.atualizar', 'usuarios.situacao.atualizar', 'usuarios.ativacao.executar',
        'estoque.itens.consultar', 'estoque.itens.criar', 'estoque.itens.atualizar',
        'fornecedores.consultar', 'fornecedores.criar', 'fornecedores.atualizar',
        'estoque.movimentacoes.consultar', 'estoque.movimentacoes.entrada.registrar',
        'estoque.movimentacoes.saida.registrar', 'estoque.movimentacoes.transferencia.registrar',
        'relatorios.estoque.consultar'
    ]
};

for (const [role, allowed] of Object.entries(expected)) {
    test(`RBAC concede a ${role} apenas as permissões da lista explícita`, () => {
        for (const permission of Object.keys(permissions)) {
            assert.equal(hasPermission(role, permission), allowed.includes(permission), permission);
        }
        for (const permission of allowed) assert.equal(hasPermission(role, permission), true, permission);
    });
}

test('RBAC nega operações indefinidas, permissões desconhecidas e perfis inválidos', () => {
    assert.deepEqual(Object.keys(permissions).sort(), [...new Set(Object.values(expected).flat())].sort());
    for (const role of Object.keys(expected)) {
        for (const permission of [
            'atendimentos.cancelar', 'triagens.registro.reabrir', 'atendimentos.medico.registro.cancelar',
            'usuarios.perfil.alterar', 'usuarios.situacao.alterar', 'estoque.movimentacoes.ajuste.registrar',
            'relatorios.estoque.exportar', '*', 'constructor', '__proto__', undefined, ['usuarios.consultar']
        ]) {
            assert.equal(hasPermission(role, permission), false);
        }
    }
    for (const role of ['ADMIN', 'gestor', 'constructor', '__proto__', undefined, null, ['admin']]) {
        assert.equal(hasPermission(role, 'usuarios.consultar'), false);
    }
});
