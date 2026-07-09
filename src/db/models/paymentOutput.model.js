module.exports = (sequelize, DataTypes) => {
  const PaymentOutput = sequelize.define(
    'PaymentOutput',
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
      consultantId: {
        type: DataTypes.STRING(20),
        allowNull: false,
        references: { model: 'consultants', key: 'consultant_id' },
      },
      // Snapshot columns below are deliberately denormalized: a bank-transfer output row must
      // stay frozen exactly as it was generated, even if the consultant's name/bank details
      // change afterwards. Re-running calculation for the same batch overwrites the row instead.
      fullName: {
        type: DataTypes.STRING(200),
        allowNull: false,
      },
      totalHours: {
        type: DataTypes.DECIMAL(8, 2),
        allowNull: false,
      },
      grossAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
      },
      tdsAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
      },
      netPayableAmount: {
        type: DataTypes.DECIMAL(14, 2),
        allowNull: false,
      },
      bankAccountNumber: {
        type: DataTypes.STRING(34),
        allowNull: false,
      },
      bankName: {
        type: DataTypes.STRING(150),
        allowNull: false,
      },
      payTransferType: {
        type: DataTypes.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'),
        allowNull: false,
      },
      transferCode: {
        type: DataTypes.STRING(34),
        allowNull: true,
      },
      country: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      generatedAt: {
        type: DataTypes.DATE,
        allowNull: false,
      },
    },
    {
      tableName: 'payment_outputs',
      updatedAt: false,
      indexes: [
        // One payment row per consultant per batch; re-calculation upserts this row.
        { unique: true, fields: ['batch_name', 'consultant_id'] },
      ],
    },
  );

  PaymentOutput.associate = (models) => {
    PaymentOutput.belongsTo(models.Consultant, { foreignKey: 'consultantId', targetKey: 'consultantId', as: 'consultant' });
  };

  return PaymentOutput;
};
