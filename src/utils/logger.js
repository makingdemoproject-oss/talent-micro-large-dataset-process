const winston = require('winston');
const config = require('../config/config');

const winstonLogger = winston.createLogger({
  level: config.env === 'development' ? 'debug' : 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message, ...meta }) => {
      const metaStr = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
      return `${timestamp} [${level}]: ${message}${metaStr}`;
    }),
  ),
  transports: [new winston.transports.Console()],
});

// Accepts calls in either order - logger.info('msg', {meta}) or logger.info({meta}, 'msg')/
// logger.error(err, 'msg') - so call sites don't have to remember a specific convention.
const normalize = (args) => {
  if (args.length === 0) return { message: '', meta: {} };
  const [first, second] = args;
  if (typeof first === 'string') {
    return { message: first, meta: second instanceof Error ? { err: second.message, stack: second.stack } : second || {} };
  }
  if (first instanceof Error) {
    return { message: second || first.message, meta: { err: first.message, stack: first.stack } };
  }
  return { message: second || '', meta: first || {} };
};

const wrap = (level) => (...args) => {
  const { message, meta } = normalize(args);
  winstonLogger[level](message, meta);
};

module.exports = {
  info: wrap('info'),
  error: wrap('error'),
  warn: wrap('warn'),
  debug: wrap('debug'),
};
