const { QueryTypes } = require('sequelize');

const applicationRoles = new Map([
    ['rita_dev', 'rita_dev_app'],
    ['rita_test', 'rita_test_app']
]);

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = applicationRoles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para a gestão de usuários.');
    const ns = context.quoteIdentifier(schema);
    const role = context.quoteIdentifier(application);

    await sequelize.transaction(async (transaction) => {
        await sequelize.query(`
            ALTER TABLE ${ns}.users
                ADD COLUMN disabled_at TIMESTAMPTZ,
                ADD COLUMN professional_council VARCHAR(16),
                ADD COLUMN professional_registration VARCHAR(40),
                ADD COLUMN professional_state VARCHAR(2);

            -- O marcador indica a classificação no momento da migration, não uma data histórica.
            UPDATE ${ns}.users SET disabled_at = statement_timestamp() WHERE NOT is_active;

            ALTER TABLE ${ns}.users
                ADD CONSTRAINT users_active_not_disabled_check CHECK (NOT is_active OR disabled_at IS NULL),
                ADD CONSTRAINT users_pending_password_check CHECK (is_active OR disabled_at IS NOT NULL OR password_hash IS NULL),
                ADD CONSTRAINT users_professional_registration_check CHECK (
                    num_nonnulls(professional_council, professional_registration, professional_state) = 0 OR (
                        num_nonnulls(professional_council, professional_registration, professional_state) = 3
                        AND professional_council ~ '^[A-Z][A-Z0-9]{1,15}$'
                        AND professional_registration ~ '^[A-Za-z0-9][A-Za-z0-9 ./-]{0,39}$'
                        AND professional_registration = btrim(professional_registration)
                        AND professional_state IN ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA',
                            'PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')
                    )
                );

            CREATE TABLE ${ns}.user_admin_events (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                user_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                operation TEXT NOT NULL CONSTRAINT user_admin_events_operation_check
                    CHECK (operation IN ('user_created', 'user_updated')),
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                details JSONB NOT NULL CONSTRAINT user_admin_events_details_check CHECK (jsonb_typeof(details) = 'object')
            );

            REVOKE ALL ON TABLE ${ns}.user_admin_events FROM PUBLIC, ${role};
            GRANT INSERT (actor_id, user_id, operation, details) ON TABLE ${ns}.user_admin_events TO ${role};
        `, { transaction });

        const unexpectedGrants = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE c.oid = pg_catalog.to_regclass($table) AND acl.grantee <> c.relowner
            LIMIT 1
        `, { bind: { table: `${ns}.user_admin_events` }, type: QueryTypes.SELECT, transaction });
        if (unexpectedGrants.length) throw new Error('Os privilégios padrão concedem acesso indevido à auditoria.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction((transaction) => context.sequelize.query(`
        DROP TABLE ${ns}.user_admin_events RESTRICT;
        ALTER TABLE ${ns}.users
            DROP CONSTRAINT users_active_not_disabled_check,
            DROP CONSTRAINT users_pending_password_check,
            DROP CONSTRAINT users_professional_registration_check,
            DROP COLUMN disabled_at,
            DROP COLUMN professional_council,
            DROP COLUMN professional_registration,
            DROP COLUMN professional_state;
    `, { transaction }));
}

module.exports = { up, down };
