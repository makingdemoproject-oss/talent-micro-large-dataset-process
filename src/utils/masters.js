const { TdsMaster, StatusMaster, ShiftMaster } = require('../db/models');

// Master tables have a handful of rows each - loading them fully per bulk-operation call
// (not per row) is cheap and keeps the row-validation loop free of per-row DB round trips.
const loadTdsMap = async () => {
  const rows = await TdsMaster.findAll({ raw: true });
  return new Map(rows.map((r) => [r.code, r]));
};

const loadStatusMap = async () => {
  const rows = await StatusMaster.findAll({ raw: true });
  return new Map(rows.map((r) => [r.code, r]));
};

const loadShiftMap = async () => {
  const rows = await ShiftMaster.findAll({ raw: true });
  return new Map(rows.map((r) => [r.code, r]));
};

module.exports = { loadTdsMap, loadStatusMap, loadShiftMap };
