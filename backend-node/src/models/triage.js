const { DataTypes, Model } = require('sequelize');

function defineTriage(sequelize, Attendance, User) {
    class Triage extends Model {}

    Triage.init({
        id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        attendanceId: { type: DataTypes.UUID, allowNull: false, unique: true, field: 'attendance_id' },
        startedBy: { type: DataTypes.UUID, allowNull: false, field: 'started_by' },
        startedAt: { type: DataTypes.DATE, allowNull: false, field: 'started_at' },
        createdAt: { type: DataTypes.DATE, allowNull: false, field: 'created_at' },
        updatedAt: { type: DataTypes.DATE, allowNull: false, field: 'updated_at' }
    }, { sequelize, modelName: 'Triage', tableName: 'triages', schema: Attendance.getTableName().schema });
    Triage.belongsTo(Attendance, { as: 'attendance', foreignKey: 'attendanceId', onDelete: 'RESTRICT' });
    Triage.belongsTo(User, { as: 'professional', foreignKey: 'startedBy', onDelete: 'RESTRICT' });
    return Triage;
}

module.exports = { defineTriage };
