module.exports = (sequelize, DataTypes) => {
  const ImportBatch = sequelize.define(
    'ImportBatch',
    {
      id: {
        type: DataTypes.BIGINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      batchName: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      type: {
        type: DataTypes.ENUM('CONSULTANT_IMPORT', 'CONSULTANT_INACTIVATE', 'TRANSACTION_IMPORT', 'PAYROLL_CALCULATION'),
        allowNull: false,
      },
      status: {
        type: DataTypes.ENUM('PROCESSING', 'SUCCESS', 'FAILED'),
        allowNull: false,
        defaultValue: 'PROCESSING',
      },
      totalRows: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      successRows: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      errorRows: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      // Truncated to a safe cap (see importBatch.service.js) - a 45L row failure could otherwise
      // try to store millions of error objects in one JSON column.
      errors: {
        type: DataTypes.JSON,
        allowNull: true,
      },
      startedAt: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      completedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      tableName: 'import_batches',
      timestamps: false,
      indexes: [{ fields: ['batch_name'] }, { fields: ['type', 'status'] }],
    },
  );

  return ImportBatch;
};
