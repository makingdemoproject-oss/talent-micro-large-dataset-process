module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('consultant_transactions', {
      id: { type: Sequelize.BIGINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      consultant_id: {
        type: Sequelize.STRING(20),
        allowNull: false,
        references: { model: 'consultants', key: 'consultant_id' },
      },
      batch_name: { type: Sequelize.STRING(100), allowNull: false },
      hours_worked: { type: Sequelize.DECIMAL(6, 2), allowNull: false },
      pay_rate_per_hour: { type: Sequelize.DECIMAL(10, 2), allowNull: false },
      shift_id: {
        type: Sequelize.TINYINT.UNSIGNED,
        allowNull: false,
        references: { model: 'shift_master', key: 'id' },
      },
      start_date: { type: Sequelize.DATEONLY, allowNull: false },
      end_date: { type: Sequelize.DATEONLY, allowNull: false },
      created_at: { type: Sequelize.DATE, allowNull: false },
    });

    // Composite index: powers the per-consultant overlap check (WHERE consultant_id = ? AND
    // start_date <= ? AND end_date >= ?) and the GROUP BY consultant_id used by payroll calc.
    await queryInterface.addIndex('consultant_transactions', ['consultant_id', 'start_date', 'end_date']);
    await queryInterface.addIndex('consultant_transactions', ['batch_name']);
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('consultant_transactions');
  },
};
