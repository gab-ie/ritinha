function createProbeMigration(table, applicationUser) {
    let created = false;

    return {
        name: 'create-probe.js',
        get created() {
            return created;
        },
        async up({ context }) {
            const { sequelize, queryGenerator } = context;
            const name = queryGenerator.quoteTable(table);
            const role = context.quoteIdentifier(applicationUser);

            await sequelize.transaction(async (transaction) => {
                await sequelize.query(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY)`, { transaction });
                await sequelize.query(`GRANT SELECT ON TABLE ${name} TO ${role}`, { transaction });
            });
            created = true;
        },
        async down({ context }) {
            await context.sequelize.transaction((transaction) => context.dropTable(table, { transaction }));
            created = false;
        }
    };
}

module.exports = { createProbeMigration };
