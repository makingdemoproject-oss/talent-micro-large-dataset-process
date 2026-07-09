module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('consultants', {
      consultant_id: { type: Sequelize.STRING(20), primaryKey: true },
      first_name: { type: Sequelize.STRING(100), allowNull: false },
      last_name: { type: Sequelize.STRING(100), allowNull: false },
      email: { type: Sequelize.STRING(150), allowNull: false, unique: true },
      country_code: { type: Sequelize.STRING(5), allowNull: false },
      mobile_number: { type: Sequelize.STRING(15), allowNull: false },
      bank_account_number: { type: Sequelize.STRING(34), allowNull: false },
      bank_name: { type: Sequelize.STRING(150), allowNull: false },
      country: { type: Sequelize.STRING(100), allowNull: false },
      pay_transfer_type: { type: Sequelize.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'), allowNull: false },
      transfer_code: { type: Sequelize.STRING(34), allowNull: true },
      bank_type_code: { type: Sequelize.STRING(20), allowNull: true },
      tds_type_id: {
        type: Sequelize.SMALLINT.UNSIGNED,
        allowNull: false,
        references: { model: 'tds_master', key: 'id' },
      },
      status_id: {
        type: Sequelize.TINYINT.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
        references: { model: 'status_master', key: 'id' },
      },
      created_at: { type: Sequelize.DATE, allowNull: false },
      updated_at: { type: Sequelize.DATE, allowNull: false },
    });

    await queryInterface.addIndex('consultants', ['status_id']);
    await queryInterface.addIndex('consultants', ['tds_type_id']);
    await queryInterface.addIndex('consultants', ['mobile_number']);
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('consultants');
  },
};
