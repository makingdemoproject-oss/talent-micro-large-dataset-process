module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('status_master', {
      id: { type: Sequelize.TINYINT.UNSIGNED, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(20), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(50), allowNull: false },
    });
  },
  down: async (queryInterface) => {
    await queryInterface.dropTable('status_master');
  },
};
