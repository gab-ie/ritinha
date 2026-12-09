const { DataTypes, Model, literal } = require('sequelize');

function definePatient(sequelize) {
    class Patient extends Model {}

    Patient.init({
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: literal('pg_catalog.gen_random_uuid()') },
        recordNumber: { type: DataTypes.BIGINT, field: 'record_number', autoIncrement: true, allowNull: false },
        fullName: { type: DataTypes.STRING(160), field: 'full_name', allowNull: false },
        socialName: { type: DataTypes.STRING(160), field: 'social_name' },
        birthDate: { type: DataTypes.DATEONLY, field: 'birth_date', allowNull: false },
        cpf: DataTypes.STRING(11),
        cns: DataTypes.STRING(15),
        dnv: DataTypes.STRING(11),
        parentName: { type: DataTypes.STRING(160), field: 'parent_name' },
        sex: DataTypes.TEXT,
        documentAbsenceReason: { type: DataTypes.TEXT, field: 'document_absence_reason' },
        phone: DataTypes.STRING(11),
        email: DataTypes.STRING(254),
        postalCode: { type: DataTypes.STRING(8), field: 'postal_code' },
        street: DataTypes.STRING(160),
        addressNumber: { type: DataTypes.STRING(20), field: 'address_number' },
        district: DataTypes.STRING(100),
        city: DataTypes.STRING(100),
        state: DataTypes.STRING(2),
        createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false, defaultValue: literal('statement_timestamp()') },
        updatedAt: { type: DataTypes.DATE, field: 'updated_at', allowNull: false, defaultValue: literal('statement_timestamp()') }
    }, { sequelize, modelName: 'Patient', tableName: 'patients', schema: 'public' });
    return Patient;
}

module.exports = { definePatient };
