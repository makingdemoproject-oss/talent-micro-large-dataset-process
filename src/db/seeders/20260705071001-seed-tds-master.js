module.exports = {
  up: async (queryInterface) => {
    await queryInterface.bulkInsert('tds_master', [
      { id: 1, code: 'STANDARD', name: 'Standard TDS', percentage: 10.0 },
      { id: 2, code: 'SENIOR_CITIZEN', name: 'Senior Citizen TDS', percentage: 7.5 },
      { id: 3, code: 'NRI', name: 'Non-Resident TDS', percentage: 20.0 },
      { id: 4, code: 'NIL', name: 'No TDS (Form 15G/15H)', percentage: 0.0 },
    ]);
  },
  down: async (queryInterface) => {
    await queryInterface.bulkDelete('tds_master', null);
  },
};
