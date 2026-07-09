module.exports = (sequelize, DataTypes) => {
  const StatusMaster = sequelize.define(
    'StatusMaster',
    {
      id: {
        type: DataTypes.TINYINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      code: {
        type: DataTypes.STRING(20),
        allowNull: false,
        unique: true,
      },
      name: {
        type: DataTypes.STRING(50),
        allowNull: false,
      },
    },
    {
      tableName: 'status_master',
      timestamps: false,
    },
  );

  StatusMaster.associate = (models) => {
    StatusMaster.hasMany(models.Consultant, { foreignKey: 'statusId', as: 'consultants' });
  };

  return StatusMaster;
};
