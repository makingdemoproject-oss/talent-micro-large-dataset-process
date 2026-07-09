const swaggerJsdoc = require('swagger-jsdoc');
const config = require('../config/config');

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Talent Micro Project - Consultant Payout API',
      version: '1.0.0',
      description:
        'Bulk-import consultants and their monthly work-hour transactions, then calculate ' +
        'TDS-adjusted payouts for bank transfer, at scale (15L consultants / 30-45L transactions).',
    },
    servers: [{ url: `http://localhost:${config.port}/v1`, description: 'Local' }],
    components: {
      schemas: {
        ApiSuccess: {
          type: 'object',
          properties: { success: { type: 'boolean', example: true }, data: { type: 'object' } },
        },
        ApiError: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            message: { type: 'string' },
          },
        },
        ImportResult: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            batchName: { type: 'string' },
            totalRows: { type: 'integer' },
            successRows: { type: 'integer' },
            errorRows: { type: 'integer' },
            errors: {
              type: 'array',
              items: {
                type: 'object',
                properties: { row: { type: 'integer' }, message: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  },
  apis: ['src/routes/*.route.js', 'src/app.js'],
};

module.exports = swaggerJsdoc(options);
