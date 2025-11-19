const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const logger = require('../utils/logger');
const config = require('../../config');

// Validation middleware
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request parameters',
        details: errors.array()
      },
      timestamp: new Date().toISOString()
    });
  }
  next();
};

// GET /api/config - Returns current configuration (excluding secrets)
router.get('/',
  async (req, res) => {
    try {
      const safeConfig = {
        server: {
          env: config.server.env,
          port: config.server.port,
          host: config.server.host
        },
        sync: {
          intervalMinutes: config.sync.intervalMinutes,
          batchSize: config.sync.batchSize,
          retryAttempts: config.sync.retryAttempts
        },
        rateLimit: {
          windowMs: config.rateLimit.windowMs,
          maxRequests: config.rateLimit.maxRequests
        },
        monitoring: {
          enabled: config.monitoring?.enabled || false,
          metricsPort: config.monitoring?.metricsPort || 9090
        }
      };

      res.json({
        success: true,
        data: safeConfig,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getConfig' });

      res.status(500).json({
        success: false,
        error: {
          code: 'CONFIG_FETCH_FAILED',
          message: 'Failed to fetch configuration'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/config/oauth - Returns OAuth configuration (excluding secrets)
router.get('/oauth',
  async (req, res) => {
    try {
      const oauthConfig = {
        redirectUris: config.oauth?.redirectUris || [],
        baseUrls: {
          moodle: config.oauth?.moodle?.baseUrl || '',
          canvas: config.oauth?.canvas?.baseUrl || ''
        },
        scopes: {
          moodle: config.oauth?.moodle?.scopes || [],
          canvas: config.oauth?.canvas?.scopes || []
        }
      };

      res.json({
        success: true,
        data: oauthConfig,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getOAuthConfig' });

      res.status(500).json({
        success: false,
        error: {
          code: 'OAUTH_CONFIG_FETCH_FAILED',
          message: 'Failed to fetch OAuth configuration'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// PUT /api/config/sync - Updates sync configuration
router.put('/sync',
  [
    body('intervalMinutes').isInt({ min: 1 }).withMessage('Interval minutes must be a positive integer'),
    body('batchSize').isInt({ min: 1, max: 1000 }).withMessage('Batch size must be between 1 and 1000'),
    body('retryAttempts').isInt({ min: 0, max: 10 }).withMessage('Retry attempts must be between 0 and 10')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { intervalMinutes, batchSize, retryAttempts } = req.body;

      // Update configuration in memory (in production, this would persist to database)
      if (config.sync) {
        config.sync.intervalMinutes = intervalMinutes;
        config.sync.batchSize = batchSize;
        config.sync.retryAttempts = retryAttempts;
      }

      logger.info('Sync configuration updated', {
        intervalMinutes,
        batchSize,
        retryAttempts
      });

      const updatedConfig = {
        intervalMinutes,
        batchSize,
        retryAttempts
      };

      res.json({
        success: true,
        data: updatedConfig,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'updateSyncConfig', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'CONFIG_UPDATE_FAILED',
          message: 'Failed to update sync configuration'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;