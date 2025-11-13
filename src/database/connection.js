const { Pool } = require('pg');
const logger = require('../utils/logger');

class DatabaseConnection {
  constructor() {
    this.pool = null;
    this.isInitialized = false;
  }

  async initialize() {
    if (this.isInitialized) {
      return;
    }

    try {
      const config = {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT) || 5432,
        database: process.env.DB_NAME || 'lms_connector',
        user: process.env.DB_USER || 'postgres',
        password: process.env.DB_PASSWORD,
        ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
        max: parseInt(process.env.DB_MAX_CONNECTIONS) || 20,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 2000,
        statement_timeout: 10000,
        query_timeout: 10000
      };

      this.pool = new Pool(config);

      // Test the connection
      const client = await this.pool.connect();
      await client.query('SELECT NOW()');
      client.release();

      this.isInitialized = true;
      logger.info('Database connection initialized successfully');

      // Handle pool errors
      this.pool.on('error', (err) => {
        logger.error('Unexpected error on idle client', err);
      });

      this.pool.on('connect', (client) => {
        logger.debug('New client connected to database');
      });

    } catch (error) {
      logger.error('Failed to initialize database connection:', error);
      throw error;
    }
  }

  async query(text, params = []) {
    if (!this.isInitialized) {
      await this.initialize();
    }

    const start = Date.now();
    try {
      const result = await this.pool.query(text, params);
      const duration = Date.now() - start;

      logger.debug('Database query executed', {
        query: text.substring(0, 100),
        duration: `${duration}ms`,
        rowCount: result.rowCount
      });

      return result;
    } catch (error) {
      const duration = Date.now() - start;
      logger.error('Database query failed', {
        query: text.substring(0, 100),
        duration: `${duration}ms`,
        error: error.message
      });
      throw error;
    }
  }

  async transaction(callback) {
    if (!this.isInitialized) {
      await this.initialize();
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.isInitialized = false;
      logger.info('Database connection pool closed');
    }
  }

  async healthCheck() {
    try {
      const result = await this.query('SELECT 1 as health_check');
      const totalConnections = this.pool.totalCount;
      const idleConnections = this.pool.idleCount;
      const waitingConnections = this.pool.waitingCount;

      return {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        connections: {
          total: totalConnections,
          idle: idleConnections,
          waiting: waitingConnections
        },
        querySuccess: result.rows[0].health_check === 1
      };
    } catch (error) {
      return {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: error.message
      };
    }
  }
}

module.exports = new DatabaseConnection();