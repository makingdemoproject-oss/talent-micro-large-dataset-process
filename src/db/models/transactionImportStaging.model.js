module.exports = (sequelize, DataTypes) => {
  const TransactionImportStaging = sequelize.define(
    'TransactionImportStaging',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batchName: { type: DataTypes.STRING(100), allowNull: false },
      rowNumber: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      consultantId: { type: DataTypes.STRING(20), allowNull: false },
      hoursWorked: { type: DataTypes.DECIMAL(6, 2), allowNull: false },
      payRatePerHour: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      shiftCode: { type: DataTypes.STRING(20), allowNull: false },
      startDate: { type: DataTypes.DATEONLY, allowNull: false },
      endDate: { type: DataTypes.DATEONLY, allowNull: false },
    },
    { tableName: 'transaction_import_staging', timestamps: false },
  );

  return TransactionImportStaging;
};
