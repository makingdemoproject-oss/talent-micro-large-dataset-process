const app = require('./app');
const config = require('./config/config');
const logger = require('./utils/logger');
const { sequelize } = require('./db/models');

const start = async () => {
  await sequelize.authenticate();
  logger.info('Database connection established');

  const server = app.listen(config.port, () => {
    logger.info(`Server listening on port ${config.port}`);
  });

  const exitHandler = () => {
    if (server) {
      server.close(() => {
        logger.info('Server closed');
        process.exit(1);
      });
    } else {
      process.exit(1);
    }
  };

  process.on('uncaughtException', (err) => {
    logger.error(err, 'Unexpected error');
    exitHandler();
  });
  process.on('unhandledRejection', (err) => {
    logger.error(err, 'Unhandled rejection');
    exitHandler();
  });
  process.on('SIGTERM', () => {
    logger.info('SIGTERM received');
    if (server) server.close();
  });
};

start().catch((err) => {
  logger.error(err, 'Failed to start server');
  process.exit(1);
});
