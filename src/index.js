require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const logger = require('./utils/logger');
const db = require('./database/connection');
const syncService = require('./services/sync');
const schedulerService = require('./services/scheduler');

// Import API routes
const authRoutes = require('./api/auth');
const configRoutes = require('./api/config');
const syncRoutes = require('./api/sync');
const studentsRoutes = require('./api/students');
const coursesRoutes = require('./api/courses');
const gradesRoutes = require('./api/grades');
const submissionsRoutes = require('./api/submissions');
const attendanceRoutes = require('./api/attendance');
const analyticsRoutes = require('./api/analytics');
const healthRoutes = require('./api/health');

class LMSConnectorServer {
  constructor() {
    this.app = express();
    this.server = null;
    this.isShuttingDown = false;
  }

  initialize() {
    this.setupMiddleware();
    this.setupRoutes();
    this.setupErrorHandling();
  }

  setupMiddleware() {
    // Security middleware
    this.app.use(helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", "data:", "https:"],
        },
      },
      crossOriginEmbedderPolicy: false
    }));

    // CORS configuration
    const corsOptions = {
      origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps or curl requests)
        if (!origin) return callback(null, true);

        // In production, you should specify allowed origins
        if (config.server.env === 'development') {
          callback(null, true);
        } else {
          const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',');
          if (allowedOrigins.includes(origin)) {
            callback(null, true);
          } else {
            callback(new Error('Not allowed by CORS'));
          }
        }
      },
      credentials: true,
      optionsSuccessStatus: 200
    };

    this.app.use(cors(corsOptions));

    // Compression
    this.app.use(compression());

    // Body parsing
    this.app.use(express.json({ limit: '10mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    // Rate limiting
    const limiter = rateLimit({
      windowMs: config.rateLimit.windowMs,
      max: config.rateLimit.maxRequests,
      message: {
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests from this IP, please try again later.'
        }
      },
      standardHeaders: true,
      legacyHeaders: false,
    });

    this.app.use('/api/', limiter);

    // Request logging
    this.app.use((req, res, next) => {
      const start = Date.now();

      res.on('finish', () => {
        const duration = Date.now() - start;
        logger.logApi('info', 'HTTP Request', {
          method: req.method,
          url: req.url,
          status: res.statusCode,
          duration: `${duration}ms`,
          userAgent: req.get('User-Agent'),
          ip: req.ip
        });
      });

      next();
    });

    // Trust proxy for accurate IP addresses
    this.app.set('trust proxy', 1);
  }

  setupRoutes() {
    // Health check endpoint (no auth required)
    this.app.use('/health', healthRoutes);

    // API routes
    this.app.use('/api/auth', authRoutes);
    this.app.use('/api/config', configRoutes);
    this.app.use('/api/sync', syncRoutes);
    this.app.use('/api/students', studentsRoutes);
    this.app.use('/api/courses', coursesRoutes);
    this.app.use('/api/grades', gradesRoutes);
    this.app.use('/api/submissions', submissionsRoutes);
    this.app.use('/api/attendance', attendanceRoutes);
    this.app.use('/api/analytics', analyticsRoutes);

    // API documentation endpoint
    this.app.get('/api', (req, res) => {
      res.json({
        success: true,
        data: {
          name: 'LMS Connector API',
          version: '1.0.0',
          description: 'Educational Data Synchronization Microservice',
          endpoints: {
            auth: '/api/auth',
            config: '/api/config',
            sync: '/api/sync',
            students: '/api/students',
            courses: '/api/courses',
            grades: '/api/grades',
            submissions: '/api/submissions',
            attendance: '/api/attendance',
            analytics: '/api/analytics',
            health: '/health'
          },
          documentation: '/api/docs'
        },
        timestamp: new Date().toISOString()
      });
    });

    // Serve static documentation if available
    this.app.use('/api/docs', express.static('docs'));

    // 404 handler
    this.app.use('*', (req, res) => {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'The requested resource was not found'
        },
        timestamp: new Date().toISOString()
      });
    });
  }

  setupErrorHandling() {
    // Global error handler
    this.app.use((error, req, res, next) => {
      logger.logError(error, {
        method: req.method,
        url: req.url,
        body: req.body,
        headers: req.headers
      });

      // Don't send error details in production
      const isDevelopment = config.server.env === 'development';

      const response = {
        success: false,
        error: {
          code: error.code || 'INTERNAL_SERVER_ERROR',
          message: isDevelopment ? error.message : 'An internal server error occurred'
        },
        timestamp: new Date().toISOString()
      };

      if (isDevelopment) {
        response.error.stack = error.stack;
        response.error.details = error.details;
      }

      res.status(error.statusCode || 500).json(response);
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Promise Rejection:', {
        reason: reason.toString(),
        promise: promise.toString()
      });
    });

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', error);
      this.gracefulShutdown('UNCAUGHT_EXCEPTION');
    });

    // Handle termination signals
    process.on('SIGTERM', () => {
      logger.info('SIGTERM received');
      this.gracefulShutdown('SIGTERM');
    });

    process.on('SIGINT', () => {
      logger.info('SIGINT received');
      this.gracefulShutdown('SIGINT');
    });
  }

  async start() {
    try {
      logger.info('Starting LMS Connector Server');

      // Initialize services
      await db.initialize();
      await syncService.initialize();
      schedulerService.initialize();

      // Start the server
      this.server = this.app.listen(config.server.port, config.server.host, () => {
        logger.info(`Server started successfully`, {
          host: config.server.host,
          port: config.server.port,
          environment: config.server.env
        });
      });

      // Handle server errors
      this.server.on('error', (error) => {
        if (error.code === 'EADDRINUSE') {
          logger.error(`Port ${config.server.port} is already in use`);
        } else {
          logger.logError(error, { operation: 'server.start' });
        }
        process.exit(1);
      });

    } catch (error) {
      logger.logError(error, { operation: 'server.start' });
      process.exit(1);
    }
  }

  async gracefulShutdown(signal) {
    if (this.isShuttingDown) {
      logger.warn('Shutdown already in progress');
      return;
    }

    this.isShuttingDown = true;
    logger.info(`Starting graceful shutdown (${signal})`);

    const shutdownTimeout = 30000; // 30 seconds
    const shutdownStart = Date.now();

    try {
      // Stop accepting new connections
      if (this.server) {
        this.server.close(async () => {
          logger.info('HTTP server stopped');
        });
      }

      // Shutdown services
      await Promise.allSettled([
        syncService.shutdown(),
        schedulerService.shutdown(),
        db.close()
      ]);

      const shutdownDuration = Date.now() - shutdownStart;
      logger.info(`Graceful shutdown completed in ${shutdownDuration}ms`);

      process.exit(0);

    } catch (error) {
      logger.logError(error, { operation: 'gracefulShutdown' });

      // Force exit after timeout
      setTimeout(() => {
        logger.error('Forced shutdown due to timeout');
        process.exit(1);
      }, shutdownTimeout);
    }
  }
}

// Create and start the server
const server = new LMSConnectorServer();
server.initialize();

// Start server if this file is run directly
if (require.main === module) {
  server.start();
}

module.exports = server;