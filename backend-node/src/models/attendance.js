const { DataTypes, Model } = require('sequelize');

function defineAttendance(sequelize, Patient) {
    class Attendance extends Model {}

    Attendance.init({
        id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
        patientId: { type: DataTypes.UUID, field: 'patient_id', allowNull: false },
        registeredBy: { type: DataTypes.UUID, field: 'registered_by', allowNull: false },
        arrivedAt: { type: DataTypes.DATE, field: 'arrived_at', allowNull: false },
        status: { type: DataTypes.STRING(24), allowNull: false },
        cancelledAt: { type: DataTypes.DATE, field: 'cancelled_at' },
        cancelledBy: { type: DataTypes.UUID, field: 'cancelled_by' },
        cancellationReason: { type: DataTypes.STRING(24), field: 'cancellation_reason' },
        createdAt: { type: DataTypes.DATE, field: 'created_at', allowNull: false },
        updatedAt: { type: DataTypes.DATE, field: 'updated_at', allowNull: false }
    }, { sequelize, modelName: 'Attendance', tableName: 'attendances', schema: Patient.getTableName().schema });
    Attendance.belongsTo(Patient, { as: 'patient', foreignKey: 'patientId' });
    return Attendance;
}

module.exports = { defineAttendance };
