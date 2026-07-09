module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('consultant_import_staging', {
      id: { type: Sequelize.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batch_name: { type: Sequelize.STRING(100), allowNull: false },
      row_number: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
      consultant_id: { type: Sequelize.STRING(20), allowNull: false },
      first_name: { type: Sequelize.STRING(100), allowNull: false },
      last_name: { type: Sequelize.STRING(100), allowNull: false },
      email: { type: Sequelize.STRING(150), allowNull: false },
      country_code: { type: Sequelize.STRING(5), allowNull: false },
      mobile_number: { type: Sequelize.STRING(15), allowNull: false },
      bank_account_number: { type: Sequelize.STRING(34), allowNull: false },
      bank_name: { type: Sequelize.STRING(150), allowNull: false },
      country: { type: Sequelize.STRING(100), allowNull: false },
      pay_transfer_type: { type: Sequelize.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'), allowNull: false },
      transfer_code: { type: Sequelize.STRING(34), allowNull: true },
      bank_type_code: { type: Sequelize.STRING(20), allowNull: true },
      tds_type_code: { type: Sequelize.STRING(30), allowNull: false },
      status_code: { type: Sequelize.STRING(20), allowNull: false },
    });
    await queryInterface.addIndex('consultant_import_staging', ['batch_name']);
    await queryInterface.addIndex('consultant_import_staging', ['batch_name', 'consultant_id']);
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('consultant_import_staging');
  },
};
