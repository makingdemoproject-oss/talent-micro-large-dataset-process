module.exports = {
  up: async (queryInterface) => {
    await queryInterface.bulkInsert('shift_master', [
      { id: 1, code: 'SHIFT_1', name: 'Shift 1 (Morning)', pay_multiplier: 1.0 },
      { id: 2, code: 'SHIFT_2', name: 'Shift 2 (Evening)', pay_multiplier: 1.25 },
      { id: 3, code: 'SHIFT_3', name: 'Shift 3 (Night)', pay_multiplier: 1.5 },
    ]);
  },
  down: async (queryInterface) => {
    await queryInterface.bulkDelete('shift_master', null);
  },
};
