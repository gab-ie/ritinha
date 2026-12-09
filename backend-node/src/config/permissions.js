const recepcao = Object.freeze(['recepcao']);
const enfermagem = Object.freeze(['enfermagem']);
const medico = Object.freeze(['medico']);
const admin = Object.freeze(['admin']);

const permissions = Object.freeze({
    'pacientes.identificacao.consultar': Object.freeze(['recepcao', 'enfermagem', 'medico']),
    'pacientes.cadastro.consultar': recepcao,
    'pacientes.cadastro.criar': recepcao,
    'pacientes.cadastro.atualizar': recepcao,
    'atendimentos.administrativo.consultar': recepcao,
    'atendimentos.chegada.registrar': recepcao,
    'atendimentos.administrativo.cancelar': recepcao,

    'triagens.fila.consultar': enfermagem,
    'triagens.registro.consultar': enfermagem,
    'triagens.registro.criar': enfermagem,
    'triagens.registro.atualizar': enfermagem,
    'triagens.registro.finalizar': enfermagem,
    'triagens.risco.classificar': enfermagem,
    'triagens.resumo.consultar': medico,

    'atendimentos.medico.fila.consultar': medico,
    'atendimentos.medico.historico.consultar': medico,
    'atendimentos.medico.registro.consultar': medico,
    'atendimentos.medico.registro.criar': medico,
    'atendimentos.medico.registro.atualizar': medico,
    'atendimentos.medico.registro.finalizar': medico,

    'usuarios.consultar': admin,
    'usuarios.criar': admin,
    'usuarios.cadastro.atualizar': admin,
    'usuarios.perfil.atualizar': admin,
    'usuarios.situacao.atualizar': admin,
    'usuarios.ativacao.executar': admin,
    'estoque.itens.consultar': admin,
    'estoque.itens.criar': admin,
    'estoque.itens.atualizar': admin,
    'fornecedores.consultar': admin,
    'fornecedores.criar': admin,
    'fornecedores.atualizar': admin,
    'estoque.movimentacoes.consultar': admin,
    'estoque.movimentacoes.entrada.registrar': admin,
    'estoque.movimentacoes.saida.registrar': admin,
    'estoque.movimentacoes.transferencia.registrar': admin,
    'relatorios.estoque.consultar': admin
});

function hasPermission(role, permission) {
    return typeof role === 'string' && typeof permission === 'string'
        && Object.hasOwn(permissions, permission) && permissions[permission].includes(role);
}

module.exports = { permissions, hasPermission };
