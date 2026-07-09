module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('import_batches', {
      id: { type: Sequelize.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batch_name: { type: Sequelize.STRING(100), allowNull: false },
      type: {
        type: Sequelize.ENUM('CONSULTANT_IMPORT', 'CONSULTANT_INACTIVATE', 'TRANSACTION_IMPORT', 'PAYROLL_CALCULATION'),
        allowNull: false,
      },
      status: {
        type: Sequelize.ENUM('PROCESSING', 'SUCCESS', 'FAILED'),
        allowNull: false,
        defaultValue: 'PROCESSING',
      },
      total_rows: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      success_rows: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      error_rows: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false, defaultValue: 0 },
      errors: { type: Sequelize.JSON, allowNull: true },
      started_at: { type: Sequelize.DATE, allowNull: false },
      completed_at: { type: Sequelize.DATE, allowNull: true },
    });

    await queryInterface.addIndex('import_batches', ['batch_name']);
    await queryInterface.addIndex('import_batches', ['type', 'status']);
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('import_batches');
  },
};
