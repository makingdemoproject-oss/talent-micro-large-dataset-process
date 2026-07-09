module.exports = (sequelize, DataTypes) => {
  const TdsMaster = sequelize.define(
    'TdsMaster',
    {
      id: {
        type: DataTypes.SMALLINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },
      code: {
        type: DataTypes.STRING(30),
        allowNull: false,
        unique: true,
      },
      name: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      percentage: {
        // % of gross pay deducted as TDS, e.g. 10.00 = 10%
        type: DataTypes.DECIMAL(5, 2),
        allowNull: false,
      },
    },
    {
      tableName: 'tds_master',
      timestamps: false,
    },
  );

  TdsMaster.associate = (models) => {
    TdsMaster.hasMany(models.Consultant, { foreignKey: 'tdsTypeId', as: 'consultants' });
  };

  return TdsMaster;
};
