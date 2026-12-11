const { DataTypes, Model, literal } = require('sequelize');

const publicFields = [
    'id', 'full_name', 'email', 'username', 'role', 'is_active', 'created_at', 'updated_at'
];
const accessFields = [...publicFields, 'password_hash', 'access_revision'];

function defineUser(sequelize) {
    class User extends Model {
        toPublic() {
            return Object.fromEntries(publicFields
                .filter((field) => this.getDataValue(field) !== undefined)
                .map((field) => [field, this.getDataValue(field)]));
        }

        toJSON() {
            return this.toPublic();
        }
    }

    User.init({
        id: {
            type: DataTypes.UUID, allowNull: false, primaryKey: true,
            defaultValue: literal('pg_catalog.gen_random_uuid()')
        },
        full_name: { type: DataTypes.TEXT, allowNull: false },
        email: { type: DataTypes.STRING(254), allowNull: false, unique: 'users_email_key' },
        username: { type: DataTypes.STRING(64), allowNull: true, unique: 'users_username_key' },
        role: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [['recepcao', 'enfermagem', 'medico', 'admin']] } },
        is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
        password_hash: { type: DataTypes.TEXT, allowNull: true },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: literal('CURRENT_TIMESTAMP') },
        updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: literal('CURRENT_TIMESTAMP') },
        disabled_at: { type: DataTypes.DATE, allowNull: true },
        professional_council: { type: DataTypes.STRING(16), allowNull: true },
        professional_registration: { type: DataTypes.STRING(40), allowNull: true },
        professional_state: { type: DataTypes.STRING(2), allowNull: true },
        access_revision: { type: DataTypes.BIGINT, allowNull: false, defaultValue: literal('0') }
    }, {
        sequelize,
        modelName: 'User',
        tableName: 'users',
        schema: 'public',
        timestamps: true,
        createdAt: 'created_at',
        updatedAt: 'updated_at',
        defaultScope: { attributes: [...publicFields] },
        scopes: {
            public: { attributes: [...publicFields] },
            authentication: { attributes: accessFields }
        },
        hooks: {
            beforeUpdate(user, options) {
                // A instância recebe os identificadores normalizados pelo banco e o timestamp.
                options.returning ??= [...publicFields];
            }
        }
    });
    return User;
}

module.exports = { defineUser, accessFields };
