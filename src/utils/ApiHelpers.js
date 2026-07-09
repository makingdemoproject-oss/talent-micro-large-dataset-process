const successResponseGenerator = (data = null, meta = null) => {
  const response = { success: true, data };
  if (meta) response.meta = meta;
  return response;
};

module.exports = { successResponseGenerator };
