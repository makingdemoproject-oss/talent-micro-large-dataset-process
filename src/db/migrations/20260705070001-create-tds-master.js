module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('tds_master', {
      id: { type: Sequelize.SMALLINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(30), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      percentage: { type: Sequelize.DECIMAL(5, 2), allowNull: false },
    });
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('tds_master');
  },
};
