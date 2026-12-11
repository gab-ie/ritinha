const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);

const supplierColumns = 'razao_social, nome_fantasia, cnpj, telefone, email, cep, logradouro, numero, complemento, bairro, municipio, uf, situacao';
const itemColumns = 'codigo_interno, nome, descricao, categoria, unidade, estoque_minimo, controle_lote_validade, situacao';
const states = "'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'";

function textField(column, limit, required = false) {
    return column + ' VARCHAR(' + limit + ')' + (required ? ' NOT NULL' : '')
        + ' CHECK (' + column + " <> '' AND " + column + ' = btrim(' + column + ') AND '
        + column + " !~ '[[:cntrl:]]')";
}

const metadata = [
    "situacao TEXT NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'inativo'))",
    'revision UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid()',
    'created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()',
    'updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()'
].join(',\n');

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = roles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para os cadastros de estoque.');
    const ns = context.quoteIdentifier(schema);
    const role = context.quoteIdentifier(application);
    await sequelize.transaction(async transaction => {
        await sequelize.query(`
            CREATE TABLE ${ns}.suppliers (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                ${textField('razao_social', 160, true)},
                ${textField('nome_fantasia', 160)},
                cnpj VARCHAR(14) NOT NULL UNIQUE CHECK (cnpj COLLATE "C" ~ '^[A-Z0-9]{12}[0-9]{2}$'),
                telefone VARCHAR(11) CHECK (telefone ~ '^[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'),
                email VARCHAR(254) CHECK (email ~ '^[^@[:space:]]+@[a-z0-9-]+([.][a-z0-9-]+)+$'),
                cep VARCHAR(8) CHECK (cep ~ '^[0-9]{8}$'),
                ${textField('logradouro', 160)},
                ${textField('numero', 20)},
                ${textField('complemento', 100)},
                ${textField('bairro', 100)},
                ${textField('municipio', 100)},
                uf VARCHAR(2) CHECK (uf IN (${states})),
                ${metadata}
            );
            CREATE INDEX suppliers_name_idx ON ${ns}.suppliers (razao_social, id);
            CREATE INDEX suppliers_state_idx ON ${ns}.suppliers (uf, razao_social, id);

            CREATE TABLE ${ns}.stock_items (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                codigo_interno VARCHAR(32) NOT NULL UNIQUE CHECK (codigo_interno COLLATE "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'),
                ${textField('nome', 160, true)},
                ${textField('descricao', 500)},
                categoria TEXT NOT NULL CHECK (categoria IN ('medicamento', 'insumo', 'material')),
                unidade TEXT NOT NULL CHECK (unidade IN ('un', 'cx', 'pct', 'fr', 'amp', 'kg', 'g', 'l', 'ml', 'm')),
                estoque_minimo NUMERIC CHECK (
                    estoque_minimo >= 0 AND estoque_minimo < 1000000000 AND scale(estoque_minimo) <= 3
                    AND (unidade NOT IN ('un', 'cx', 'pct', 'fr', 'amp') OR estoque_minimo = trunc(estoque_minimo))
                ),
                controle_lote_validade TEXT NOT NULL DEFAULT 'nenhum'
                    CHECK (controle_lote_validade IN ('nenhum', 'lote', 'validade', 'lote_validade')),
                ${metadata}
            );
            CREATE INDEX stock_items_name_idx ON ${ns}.stock_items (nome, id);
            CREATE INDEX stock_items_category_idx ON ${ns}.stock_items (categoria, nome, id);

            CREATE TABLE ${ns}.inventory_registration_events (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                supplier_id UUID REFERENCES ${ns}.suppliers (id) ON DELETE RESTRICT,
                stock_item_id UUID REFERENCES ${ns}.stock_items (id) ON DELETE RESTRICT,
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                operation TEXT NOT NULL CHECK (operation IN ('created', 'updated')),
                changed_fields TEXT[] NOT NULL CHECK (
                    cardinality(changed_fields) > 0 AND array_position(changed_fields, NULL) IS NULL AND (
                        (supplier_id IS NOT NULL AND stock_item_id IS NULL AND changed_fields <@ ARRAY[
                            'razaoSocial','nomeFantasia','cnpj','telefone','email','cep','logradouro','numero',
                            'complemento','bairro','municipio','uf','situacao'
                        ]::text[]) OR
                        (supplier_id IS NULL AND stock_item_id IS NOT NULL AND changed_fields <@ ARRAY[
                            'codigoInterno','nome','descricao','categoria','unidade','estoqueMinimo','controleLoteValidade','situacao'
                        ]::text[])
                    )
                )
            );

            REVOKE ALL ON TABLE ${ns}.suppliers, ${ns}.stock_items, ${ns}.inventory_registration_events FROM PUBLIC, ${role};
            GRANT SELECT ON TABLE ${ns}.suppliers, ${ns}.stock_items TO ${role};
            GRANT INSERT (${supplierColumns}), UPDATE (${supplierColumns}, updated_at, revision) ON TABLE ${ns}.suppliers TO ${role};
            GRANT INSERT (${itemColumns}), UPDATE (nome, descricao, categoria, unidade, estoque_minimo,
                controle_lote_validade, situacao, updated_at, revision) ON TABLE ${ns}.stock_items TO ${role};
            GRANT INSERT (actor_id, supplier_id, stock_item_id, operation, changed_fields)
                ON TABLE ${ns}.inventory_registration_events TO ${role};
        `, { transaction });

        const audit = `${ns}.inventory_registration_events`;
        const [unexpected] = await sequelize.query(`
            SELECT EXISTS (
                SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
                WHERE c.oid IN (to_regclass($suppliers), to_regclass($items), to_regclass($audit))
                  AND acl.grantee NOT IN (c.relowner, $app::regrole)
            ) OR has_table_privilege($app::name, $audit, 'SELECT, UPDATE, DELETE, TRUNCATE')
              OR has_any_column_privilege($app::name, $audit, 'SELECT, UPDATE')
              OR has_table_privilege($app::name, $suppliers, 'DELETE, TRUNCATE')
              OR has_table_privilege($app::name, $items, 'DELETE, TRUNCATE')
              OR has_column_privilege($app::name, $items, 'codigo_interno', 'UPDATE') AS found
        `, { bind: { app: application, suppliers: `${ns}.suppliers`, items: `${ns}.stock_items`, audit },
            type: 'SELECT', transaction });
        if (unexpected.found) throw new Error('Privilégios indevidos nos cadastros de estoque.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.suppliers, ${ns}.stock_items, ${ns}.inventory_registration_events IN ACCESS EXCLUSIVE MODE;
        DO $guard$
        BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.suppliers)
                OR EXISTS (SELECT 1 FROM ${ns}.stock_items)
                OR EXISTS (SELECT 1 FROM ${ns}.inventory_registration_events) THEN
                RAISE EXCEPTION 'Reversão bloqueada. Existem cadastros ou eventos de estoque.';
            END IF;
        END
        $guard$;
        DROP TABLE ${ns}.inventory_registration_events RESTRICT;
        DROP TABLE ${ns}.stock_items, ${ns}.suppliers RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
