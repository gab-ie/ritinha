const { QueryTypes } = require('sequelize');

const applicationRoles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);
const edgeSpaces = ' \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000\ufeff';
const canonicalText = column => `${column} <> '' AND ${column} = btrim(${column}, '${edgeSpaces}')
    AND ${column} !~ '[[:cntrl:]\u2028\u2029]'`;

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = applicationRoles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para pacientes.');
    const ns = context.quoteIdentifier(schema);
    const role = context.quoteIdentifier(application);
    const editable = 'full_name, social_name, birth_date, cpf, cns, dnv, parent_name, sex, document_absence_reason, phone, email, postal_code, street, address_number, district, city, state';
    await sequelize.transaction(async (transaction) => {
        await sequelize.query(`
            CREATE TABLE ${ns}.patients (
                id UUID DEFAULT pg_catalog.gen_random_uuid() CONSTRAINT patients_pkey PRIMARY KEY,
                record_number BIGINT GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME ${ns}.patients_record_number_seq)
                    CONSTRAINT patients_record_number_key UNIQUE,
                full_name VARCHAR(160) NOT NULL CONSTRAINT patients_full_name_check CHECK (${canonicalText('full_name')}),
                social_name VARCHAR(160) CONSTRAINT patients_social_name_check CHECK (${canonicalText('social_name')}),
                birth_date DATE NOT NULL CONSTRAINT patients_birth_date_check
                    CHECK (birth_date >= DATE '0001-01-01' AND birth_date <= (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date),
                cpf VARCHAR(11) CONSTRAINT patients_cpf_key UNIQUE CONSTRAINT patients_cpf_format_check CHECK (cpf ~ '^[0-9]{11}$'),
                cns VARCHAR(15) CONSTRAINT patients_cns_key UNIQUE CONSTRAINT patients_cns_format_check CHECK (cns ~ '^[12789][0-9]{14}$'),
                dnv VARCHAR(11) CONSTRAINT patients_dnv_format_check CHECK (dnv ~ '^([0-9]{8}|[0-9]{11})$'),
                parent_name VARCHAR(160) CONSTRAINT patients_parent_name_check CHECK (${canonicalText('parent_name')}),
                sex TEXT CONSTRAINT patients_sex_check CHECK (sex IN ('feminino', 'masculino', 'indeterminado')),
                document_absence_reason TEXT CONSTRAINT patients_document_reason_check CHECK (
                    (cpf IS NOT NULL AND document_absence_reason IS NULL) OR
                    (cpf IS NULL AND document_absence_reason IS NOT NULL AND
                        document_absence_reason IN ('nao_possui', 'nao_apresentado', 'impossibilitado_informar'))
                ),
                phone VARCHAR(11) CONSTRAINT patients_phone_check CHECK (phone ~ '^[1-9][0-9]([2-5][0-9]{7}|9[0-9]{8})$'),
                email VARCHAR(254) CONSTRAINT patients_email_check CHECK (
                    ${canonicalText('email')} AND email ~ '^[^@[:space:]]+@[a-z0-9-]+([.][a-z0-9-]+)+$'
                ),
                postal_code VARCHAR(8) CONSTRAINT patients_postal_code_check CHECK (postal_code ~ '^[0-9]{8}$'),
                street VARCHAR(160) CONSTRAINT patients_street_check CHECK (${canonicalText('street')}),
                address_number VARCHAR(20) CONSTRAINT patients_address_number_check CHECK (${canonicalText('address_number')}),
                district VARCHAR(100) CONSTRAINT patients_district_check CHECK (${canonicalText('district')}),
                city VARCHAR(100) CONSTRAINT patients_city_check CHECK (${canonicalText('city')}),
                state VARCHAR(2) CONSTRAINT patients_state_check CHECK (state IN (
                    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
                )),
                created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
            );
            CREATE INDEX patients_name_id_idx ON ${ns}.patients (full_name, id);

            CREATE TABLE ${ns}.patient_registration_events (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                patient_id UUID NOT NULL REFERENCES ${ns}.patients (id) ON DELETE RESTRICT,
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                operation TEXT NOT NULL CONSTRAINT patient_registration_events_operation_check
                    CHECK (operation IN ('patient_created', 'patient_updated')),
                changed_fields TEXT[] NOT NULL CONSTRAINT patient_registration_events_fields_check CHECK (
                    cardinality(changed_fields) > 0 AND array_position(changed_fields, NULL) IS NULL AND changed_fields <@ ARRAY[
                        'fullName', 'socialName', 'birthDate', 'cpf', 'cns', 'dnv', 'parentName', 'sex', 'documentAbsenceReason',
                        'phone', 'email', 'postalCode', 'street', 'addressNumber', 'district', 'city', 'state'
                    ]::text[]
                )
            );

            REVOKE ALL ON TABLE ${ns}.patients, ${ns}.patient_registration_events FROM PUBLIC, ${role};
            REVOKE ALL ON SEQUENCE ${ns}.patients_record_number_seq FROM PUBLIC, ${role};
            GRANT SELECT ON TABLE ${ns}.patients TO ${role};
            GRANT INSERT (${editable}), UPDATE (${editable}, updated_at) ON TABLE ${ns}.patients TO ${role};
            GRANT INSERT (actor_id, patient_id, operation, changed_fields) ON TABLE ${ns}.patient_registration_events TO ${role};
        `, { transaction });

        const unexpected = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE (c.oid = pg_catalog.to_regclass($patients) AND acl.grantee NOT IN (c.relowner, $app::regrole))
                OR (c.oid = pg_catalog.to_regclass($events) AND acl.grantee <> c.relowner)
                OR (c.oid = pg_catalog.to_regclass($sequence) AND acl.grantee <> c.relowner)
            LIMIT 1
        `, { bind: { patients: `${ns}.patients`, events: `${ns}.patient_registration_events`,
            sequence: `${ns}.patients_record_number_seq`, app: application },
            type: QueryTypes.SELECT, transaction });
        if (unexpected.length) throw new Error('Os privilégios padrão concedem acesso indevido aos dados de pacientes.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction((transaction) => context.sequelize.query(`
        DROP TABLE ${ns}.patient_registration_events RESTRICT;
        DROP TABLE ${ns}.patients RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
