module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('shift_master', {
      id: { type: Sequelize.TINYINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(20), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(50), allowNull: false },
      pay_multiplier: { type: Sequelize.DECIMAL(4, 2), allowNull: false, defaultValue: 1.0 },
    });
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('shift_master');
  },
};
