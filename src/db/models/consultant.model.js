module.exports = (sequelize, DataTypes) => {
  const Consultant = sequelize.define(
    'Consultant',
    {
      // Business key used in every import/export file. Kept as the primary key (instead of a
      // surrogate int id) because every downstream table (transactions, output) and every API
      // contract already speaks in consultantId - using it as PK avoids an extra join/lookup
      // on the hottest read path (transaction import + payroll calculation), at the small cost
      // of a slightly larger index than a BIGINT would be. See README "Design Decisions".
      consultantId: {
        type: DataTypes.STRING(20),
        primaryKey: true,
      },
      firstName: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      lastName: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      email: {
        type: DataTypes.STRING(150),
        allowNull: false,
        unique: true,
      },
      countryCode: {
        // dialling code, e.g. +91, +1, +44 - kept separate from the number so the same
        // mobileNumber digits from two different countries never collide
        type: DataTypes.STRING(5),
        allowNull: false,
      },
      mobileNumber: {
        type: DataTypes.STRING(15),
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
      country: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      payTransferType: {
        type: DataTypes.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'),
        allowNull: false,
      },
      transferCode: {
        // actual IBAN / SWIFT / IFSC code value. Not applicable (empty) for CHEQUE.
        type: DataTypes.STRING(34),
        allowNull: true,
      },
      bankTypeCode: {
        // internal classification code of the bank (assignment: "Actual Code of bank type")
        type: DataTypes.STRING(20),
        allowNull: true,
      },
      tdsTypeId: {
        type: DataTypes.SMALLINT.UNSIGNED,
        allowNull: false,
        references: { model: 'tds_master', key: 'id' },
      },
      statusId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
        references: { model: 'status_master', key: 'id' },
      },
    },
    {
      tableName: 'consultants',
      indexes: [
        { fields: ['status_id'] },
        { fields: ['tds_type_id'] },
        { fields: ['mobile_number'] },
      ],
    },
  );

  Consultant.associate = (models) => {
    Consultant.belongsTo(models.TdsMaster, { foreignKey: 'tdsTypeId', as: 'tdsType' });
    Consultant.belongsTo(models.StatusMaster, { foreignKey: 'statusId', as: 'status' });
    Consultant.hasMany(models.ConsultantTransaction, { foreignKey: 'consultantId', as: 'transactions' });
    Consultant.hasMany(models.PaymentOutput, { foreignKey: 'consultantId', as: 'paymentOutputs' });
  };

  return Consultant;
};
