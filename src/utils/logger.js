const winston = require('winston');
const DailyRotateFile = require('winston-daily-rotate-file');
const config = require('../../config');

// Custom format for consistent logging
const customFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json(),
  winston.format.printf(({ timestamp, level, message, stack, ...meta }) => {
    const logEntry = {
      timestamp,
      level,
      message,
      ...meta
    };

    if (stack) {
      logEntry.stack = stack;
    }

    return JSON.stringify(logEntry);
  })
);

// Console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize(),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.printf(({ timestamp, level, message, stack, ...meta }) => {
    let log = `${timestamp} [${level}]: ${message}`;

    if (Object.keys(meta).length > 0) {
      log += ` ${JSON.stringify(meta)}`;
    }

    if (stack) {
      log += `\n${stack}`;
    }

    return log;
  })
);

// Create logger instance
const logger = winston.createLogger({
  level: config.logging.level,
  format: customFormat,
  defaultMeta: {
    service: 'lms-connector'
  },
  transports: [
    // Error log file
    new DailyRotateFile({
      filename: `${config.logging.filePath}/error-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxSize: config.logging.maxSize,
      maxFiles: config.logging.maxFiles,
      zippedArchive: true
    }),

    // Combined log file
    new DailyRotateFile({
      filename: `${config.logging.filePath}/combined-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxSize: config.logging.maxSize,
      maxFiles: config.logging.maxFiles,
      zippedArchive: true
    }),

    // Sync-specific log file
    new DailyRotateFile({
      filename: `${config.logging.filePath}/sync-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxSize: config.logging.maxSize,
      maxFiles: config.logging.maxFiles,
      zippedArchive: true,
      level: 'info'
    })
  ],

  // Handle uncaught exceptions
  exceptionHandlers: [
    new DailyRotateFile({
      filename: `${config.logging.filePath}/exceptions-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxSize: config.logging.maxSize,
      maxFiles: config.logging.maxFiles,
      zippedArchive: true
    })
  ],

  // Handle unhandled promise rejections
  rejectionHandlers: [
    new DailyRotateFile({
      filename: `${config.logging.filePath}/rejections-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxSize: config.logging.maxSize,
      maxFiles: config.logging.maxFiles,
      zippedArchive: true
    })
  ]
});

// Add console transport for development
if (config.server.env === 'development') {
  logger.add(new winston.transports.Console({
    format: consoleFormat
  }));
}

// Create a stream object for Morgan HTTP logger
logger.stream = {
  write: (message) => {
    logger.info(message.trim(), { type: 'http' });
  }
};

// Helper methods for structured logging
logger.logSync = (level, message, meta = {}) => {
  logger.log(level, message, { ...meta, type: 'sync' });
};

logger.logApi = (level, message, meta = {}) => {
  logger.log(level, message, { ...meta, type: 'api' });
};

logger.logAuth = (level, message, meta = {}) => {
  logger.log(level, message, { ...meta, type: 'auth' });
};

logger.logDatabase = (level, message, meta = {}) => {
  logger.log(level, message, { ...meta, type: 'database' });
};

// Performance logging
logger.logPerformance = (operation, duration, meta = {}) => {
  logger.info(`Performance: ${operation}`, {
    ...meta,
    type: 'performance',
    operation,
    duration: `${duration}ms`
  });
};

// Error logging with context
logger.logError = (error, context = {}) => {
  logger.error(error.message || 'Unknown error', {
    ...context,
    type: 'error',
    stack: error.stack,
    code: error.code,
    status: error.status
  });
};

// Security event logging
logger.logSecurity = (event, details = {}) => {
  logger.warn(`Security Event: ${event}`, {
    ...details,
    type: 'security',
    event
  });
};

// Database query logging
logger.logQuery = (query, duration, params = []) => {
  if (config.server.env === 'development') {
    logger.debug('Database query executed', {
      type: 'database',
      query: query.substring(0, 200),
      duration: `${duration}ms`,
      paramCount: params.length
    });
  }
};

// Sync progress logging
logger.logSyncProgress = (platform, syncType, processed, total, errors = []) => {
  const percentage = total > 0 ? Math.round((processed / total) * 100) : 0;

  logger.info(`Sync Progress: ${platform} - ${syncType}`, {
    type: 'sync',
    platform,
    syncType,
    processed,
    total,
    percentage,
    errors: errors.length,
    hasErrors: errors.length > 0
  });
};

module.exports = logger;