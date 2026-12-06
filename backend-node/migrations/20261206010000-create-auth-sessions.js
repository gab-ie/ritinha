const { QueryTypes } = require('sequelize');

const applicationRoles = new Map([
    ['rita_dev', 'rita_dev_app'],
    ['rita_test', 'rita_test_app']
]);

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = applicationRoles.get(sequelize.getDatabaseName());
    if (!application) {
        throw new Error('Banco sem papel de aplicação definido para a migration de sessões.');
    }
    const role = context.quoteIdentifier(application);
    const namespace = context.quoteIdentifier(schema);
    const table = `${namespace}.auth_sessions`;

    await sequelize.transaction(async (transaction) => {
        await sequelize.query(`
            CREATE TABLE ${table} (
                token_hash TEXT CONSTRAINT auth_sessions_pkey PRIMARY KEY
                    CONSTRAINT auth_sessions_token_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
                user_id UUID NOT NULL CONSTRAINT auth_sessions_user_fkey
                    REFERENCES ${namespace}.users (id) ON DELETE CASCADE,
                csrf_token VARCHAR(43) NOT NULL
                    CONSTRAINT auth_sessions_csrf_check CHECK (csrf_token ~ '^[A-Za-z0-9_-]{43}$'),
                expires_at TIMESTAMPTZ NOT NULL,
                absolute_expires_at TIMESTAMPTZ NOT NULL,
                CONSTRAINT auth_sessions_expiry_check CHECK (expires_at <= absolute_expires_at)
            );
            CREATE INDEX auth_sessions_expires_at_idx ON ${table} (expires_at);
            CREATE INDEX auth_sessions_user_id_idx ON ${table} (user_id);
            REVOKE ALL ON TABLE ${table} FROM PUBLIC, ${role};
            GRANT SELECT, INSERT, DELETE ON TABLE ${table} TO ${role};
            GRANT UPDATE (expires_at) ON TABLE ${table} TO ${role};
        `, { transaction });

        const unexpectedGrants = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE c.oid = pg_catalog.to_regclass($table)
              AND acl.grantee NOT IN (c.relowner, $app::regrole)
            LIMIT 1
        `, { bind: { table, app: application }, type: QueryTypes.SELECT, transaction });
        if (unexpectedGrants.length) {
            throw new Error('Os privilégios padrão concedem acesso à tabela de sessões fora do ambiente.');
        }
    });
}

async function down({ context }, schema = 'public') {
    const namespace = context.quoteIdentifier(schema);
    await context.sequelize.transaction((transaction) =>
        context.sequelize.query(`DROP TABLE ${namespace}.auth_sessions RESTRICT`, { transaction }));
}

module.exports = { up, down };
