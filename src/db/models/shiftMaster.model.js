module.exports = (sequelize, DataTypes) => {
  const ShiftMaster = sequelize.define(
    'ShiftMaster',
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
      payMultiplier: {
        // multiplies (hoursWorked * payRatePerHour) for that shift, e.g. Shift 3 (night) = 1.50
        type: DataTypes.DECIMAL(4, 2),
        allowNull: false,
        defaultValue: 1.0,
      },
    },
    {
      tableName: 'shift_master',
      timestamps: false,
    },
  );

  ShiftMaster.associate = (models) => {
    ShiftMaster.hasMany(models.ConsultantTransaction, { foreignKey: 'shiftId', as: 'transactions' });
  };

  return ShiftMaster;
};
