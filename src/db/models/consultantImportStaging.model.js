module.exports = (sequelize, DataTypes) => {
  const ConsultantImportStaging = sequelize.define(
    'ConsultantImportStaging',
    {
      id: { type: DataTypes.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batchName: { type: DataTypes.STRING(100), allowNull: false },
      rowNumber: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
      consultantId: { type: DataTypes.STRING(20), allowNull: false },
      firstName: { type: DataTypes.STRING(100), allowNull: false },
      lastName: { type: DataTypes.STRING(100), allowNull: false },
      email: { type: DataTypes.STRING(150), allowNull: false },
      countryCode: { type: DataTypes.STRING(5), allowNull: false },
      mobileNumber: { type: DataTypes.STRING(15), allowNull: false },
      bankAccountNumber: { type: DataTypes.STRING(34), allowNull: false },
      bankName: { type: DataTypes.STRING(150), allowNull: false },
      country: { type: DataTypes.STRING(100), allowNull: false },
      payTransferType: { type: DataTypes.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'), allowNull: false },
      transferCode: { type: DataTypes.STRING(34), allowNull: true },
      bankTypeCode: { type: DataTypes.STRING(20), allowNull: true },
      tdsTypeCode: { type: DataTypes.STRING(30), allowNull: false },
      statusCode: { type: DataTypes.STRING(20), allowNull: false },
    },
    { tableName: 'consultant_import_staging', timestamps: false },
  );

  return ConsultantImportStaging;
};
