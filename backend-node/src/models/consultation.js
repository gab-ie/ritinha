const { DataTypes, Model } = require('sequelize');
const { textLimits } = require('../services/consultation-fields');
const { columnName } = require('../services/triage-fields');

function defineConsultation(sequelize, Attendance, User) {
    class Consultation extends Model {}
    Consultation.init({
        id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        attendanceId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'attendance_id' },
        startedBy: { type: DataTypes.UUID, allowNull: false, field: 'started_by' },
        startedAt: { type: DataTypes.DATE, allowNull: false, field: 'started_at' },
        createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
        updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' },
        version: { type: DataTypes.INTEGER, allowNull: false },
        ...Object.fromEntries(Object.entries(textLimits).map(([field, size]) =>
            [field, { type: DataTypes.STRING(size), field: columnName(field) }])),
        icd10Code: { type: DataTypes.STRING(5), field: 'icd10_code' },
        followUpDate: { type: DataTypes.DATEONLY, field: 'follow_up_date' }
    }, { sequelize, modelName: 'Consultation', tableName: 'consultations', schema: Attendance.getTableName().schema });
    Consultation.belongsTo(Attendance, { as: 'attendance', foreignKey: 'attendanceId', onDelete: 'RESTRICT' });
    Consultation.belongsTo(User, { as: 'professional', foreignKey: 'startedBy', onDelete: 'RESTRICT' });
    return Consultation;
}

module.exports = { defineConsultation };
