module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('payment_outputs', {
      id: { type: Sequelize.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batch_name: { type: Sequelize.STRING(100), allowNull: false },
      consultant_id: {
        type: Sequelize.STRING(20),
        allowNull: false,
        references: { model: 'consultants', key: 'consultant_id' },
      },
      full_name: { type: Sequelize.STRING(200), allowNull: false },
      total_hours: { type: Sequelize.DECIMAL(8, 2), allowNull: false },
      gross_amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      tds_amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      net_payable_amount: { type: Sequelize.DECIMAL(14, 2), allowNull: false },
      bank_account_number: { type: Sequelize.STRING(34), allowNull: false },
      bank_name: { type: Sequelize.STRING(150), allowNull: false },
      pay_transfer_type: { type: Sequelize.ENUM('IBAN', 'SWIFT', 'IFSC', 'CHEQUE'), allowNull: false },
      transfer_code: { type: Sequelize.STRING(34), allowNull: true },
      country: { type: Sequelize.STRING(100), allowNull: false },
      generated_at: { type: Sequelize.DATE, allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false },
    });

    await queryInterface.addIndex('payment_outputs', ['batch_name', 'consultant_id'], { unique: true });
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('payment_outputs');
  },
};
