module.exports = (sequelize, DataTypes) => {
  const ConsultantTransaction = sequelize.define(
    'ConsultantTransaction',
    {
      id: {
        type: DataTypes.BIGINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      consultantId: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: 'consultants', key: 'consultant_id' },
      },
      batchName: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      hoursWorked: {
        type: DataTypes.DECIMAL(6, 2),
        allowNull: false,
      },
      payRatePerHour: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
      },
      shiftId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        references: { model: 'shift_master', key: 'id' },
      },
      startDate: {
        type: DataTypes.DATEONLY,
        allowNull: false,
      },
      endDate: {
        type: DataTypes.DATEONLY,
        allowNull: false,
      },
    },
    {
      tableName: 'consultant_transactions',
      updatedAt: false,
      indexes: [
        // Powers both the overlap check (per consultant, date range) and the payroll
        // aggregation query (group by consultant within a batch).
        { fields: ['consultant_id', 'start_date', 'end_date'] },
        { fields: ['batch_name'] },
      ],
    },
  );

  ConsultantTransaction.associate = (models) => {
    ConsultantTransaction.belongsTo(models.Consultant, { foreignKey: 'consultantId', targetKey: 'consultantId', as: 'consultant' });
    ConsultantTransaction.belongsTo(models.ShiftMaster, { foreignKey: 'shiftId', as: 'shift' });
  };

  return ConsultantTransaction;
};
