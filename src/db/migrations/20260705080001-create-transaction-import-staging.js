module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('transaction_import_staging', {
      id: { type: Sequelize.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      batch_name: { type: Sequelize.STRING(100), allowNull: false },
      row_number: { type: Sequelize.INTEGER.UNSIGNED, allowNull: false },
      consultant_id: { type: Sequelize.STRING(20), allowNull: false },
      hours_worked: { type: Sequelize.DECIMAL(6, 2), allowNull: false },
      pay_rate_per_hour: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      shift_code: { type: Sequelize.STRING(20), allowNull: false },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      end_date: { type: Sequelize.DATEONLY, allowNull: false },
    });
    // Powers the SQL-side overlap self-joins (intra-batch and against the committed table).
    await queryInterface.addIndex('transaction_import_staging', ['batch_name', 'consultant_id', 'start_date', 'end_date'], {
      name: 'txn_staging_batch_consultant_dates_idx',
    });
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('transaction_import_staging');
  },
};
