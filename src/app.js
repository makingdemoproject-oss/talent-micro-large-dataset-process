const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const hpp = require('hpp');
const xss = require('xss-clean');
const httpStatus = require('http-status');
const routes = require('./routes');
const config = require('./config/config');
const { sequelize } = require('./db/models');
const { globalLimiter } = require('./middlewares/rateLimiter');
const { errorConverter, errorHandler } = require('./middlewares/error');
const ApiError = require('./utils/ApiError');

const app = express();

app.use(helmet());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ limit: '2mb', extended: true }));
app.use(xss()); // sanitizes req.body/query/params against XSS payloads
app.use(hpp()); // strips duplicate query-string keys (HTTP Parameter Pollution)
app.use(compression()); // gzip responses - the payroll output listing can get large
app.use(cors());

if (config.env === 'production') {
  app.use(globalLimiter);
}

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Liveness + DB-connectivity check
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service and database are both reachable
 *       503:
 *         description: Database is unreachable
 */
app.get('/health', async (req, res) => {
  try {
    await sequelize.authenticate();
    res.status(httpStatus.OK).send({ success: true, data: { status: 'ok', db: 'connected' } });
  } catch (err) {
    res.status(httpStatus.SERVICE_UNAVAILABLE).send({ success: false, data: { status: 'error', db: 'unreachable' } });
  }
});

app.use('/v1', routes);

app.use((req, res, next) => {
  next(new ApiError(httpStatus.NOT_FOUND, 'Not found'));
});

app.use(errorConverter);
app.use(errorHandler);

module.exports = app;
