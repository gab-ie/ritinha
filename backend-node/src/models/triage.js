const { DataTypes, Model } = require('sequelize');
const { textLimits, integers, decimals, choices, columnName } = require('../services/triage-fields');

const clinicalTypes = {
    ...Object.fromEntries(Object.entries(textLimits).map(([field, size]) => [field, DataTypes.STRING(size)])),
    ...Object.fromEntries(integers.map(field => [field, DataTypes.SMALLINT])),
    ...Object.fromEntries(Object.entries(decimals).map(([field, size]) => [field, DataTypes.DECIMAL(...size)])),
    ...Object.fromEntries(Object.keys(choices).map(field => [field, DataTypes.STRING(field === 'riskClassification' ? 120 : 20)]))
};

function defineTriage(sequelize, Attendance, User) {
    class Triage extends Model {}

    Triage.init({
        id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        attendanceId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'attendance_id' },
        startedBy: { type: DataTypes.UUID, allowNull: false, field: 'started_by' },
        startedAt: { type: DataTypes.DATE, allowNull: false, field: 'started_at' },
        createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
        updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' },
        version: { type: DataTypes.INTEGER, allowNull: false },
        riskClassifiedBy: { type: DataTypes.UUID, field: 'risk_classified_by' },
        riskClassifiedAt: { type: DataTypes.DATE, field: 'risk_classified_at' },
        finalizedBy: { type: DataTypes.UUID, field: 'finalized_by' },
        finalizedAt: { type: DataTypes.DATE, field: 'finalized_at' },
        ...Object.fromEntries(Object.entries(clinicalTypes).map(([field, type]) => [field, { type, field: columnName(field) }]))
    }, { sequelize, modelName: 'Triage', tableName: 'triages', schema: Attendance.getTableName().schema });
    Triage.belongsTo(Attendance, { as: 'attendance', foreignKey: 'attendanceId', onDelete: 'RESTRICT' });
    Triage.belongsTo(User, { as: 'professional', foreignKey: 'startedBy', onDelete: 'RESTRICT' });
    return Triage;
}

module.exports = { defineTriage };
