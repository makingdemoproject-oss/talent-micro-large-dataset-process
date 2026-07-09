module.exports = {
  up: async (queryInterface) => {
    await queryInterface.bulkInsert('status_master', [
      { id: 1, code: 'ACTIVE', name: 'Active' },
      { id: 2, code: 'INACTIVE', name: 'Inactive' },
      { id: 3, code: 'SUSPENDED', name: 'Suspended' },
      { id: 4, code: 'TERMINATED', name: 'Terminated' },
    ]);
  },
  down: async (queryInterface) => {
    await queryInterface.bulkDelete('status_master', null);
  },
};
