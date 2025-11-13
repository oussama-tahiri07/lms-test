require('dotenv').config();

const config = {
  // Server Configuration
  server: {
    env: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.PORT) || 3000,
    host: process.env.HOST || 'localhost'
  },

  // Database Configuration
  database: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT) || 5432,
    name: process.env.DB_NAME || 'lms_connector',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    ssl: process.env.DB_SSL === 'true',
    maxConnections: parseInt(process.env.DB_MAX_CONNECTIONS) || 20
  },

  // OAuth Configuration
  oauth: {
    moodle: {
      clientId: process.env.MOODLE_CLIENT_ID,
      clientSecret: process.env.MOODLE_CLIENT_SECRET,
      redirectUri: process.env.MOODLE_REDIRECT_URI,
      baseUrl: process.env.MOODLE_BASE_URL,
      apiToken: process.env.MOODLE_API_TOKEN,
      scopes: ['moodle/webservice:core', 'moodle/grade:export', 'moodle/user:read']
    },
    canvas: {
      clientId: process.env.CANVAS_CLIENT_ID,
      clientSecret: process.env.CANVAS_CLIENT_SECRET,
      redirectUri: process.env.CANVAS_REDIRECT_URI,
      baseUrl: process.env.CANVAS_BASE_URL,
      scopes: [
        'url:GET|/api/v1/courses',
        'url:GET|/api/v1/users',
        'url:GET|/api/v1/assignments',
        'url:GET|/api/v1/submissions'
      ]
    }
  },

  // JWT Configuration
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d'
  },

  // Sync Configuration
  sync: {
    intervalMinutes: parseInt(process.env.SYNC_INTERVAL_MINUTES) || 60,
    batchSize: parseInt(process.env.SYNC_BATCH_SIZE) || 100,
    retryAttempts: parseInt(process.env.SYNC_RETRY_ATTEMPTS) || 5,
    retryDelayMs: parseInt(process.env.SYNC_RETRY_DELAY_MS) || 5000
  },

  // Logging Configuration
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    filePath: process.env.LOG_FILE_PATH || './logs',
    maxSize: process.env.LOG_MAX_SIZE || '20m',
    maxFiles: process.env.LOG_MAX_FILES || '14d'
  },

  // Rate Limiting Configuration
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100
  },

  // Security Configuration
  security: {
    bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS) || 12,
    encryptionKey: process.env.ENCRYPTION_KEY
  },

  // Monitoring Configuration
  monitoring: {
    healthCheckEnabled: process.env.HEALTH_CHECK_ENABLED === 'true',
    metricsEnabled: process.env.METRICS_ENABLED === 'true'
  }
};

// Validation
const requiredEnvVars = [
  'JWT_SECRET',
  'ENCRYPTION_KEY'
];

const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);

if (missingVars.length > 0) {
  console.error(`Missing required environment variables: ${missingVars.join(', ')}`);
  console.error('Please check your .env file and ensure all required variables are set.');
  process.exit(1);
}

// Environment-specific overrides
if (config.server.env === 'development') {
  config.logging.level = 'debug';
  config.monitoring.metricsEnabled = true;
}

if (config.server.env === 'production') {
  config.logging.level = 'warn';
}

module.exports = config;