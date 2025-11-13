const express = require('express');
const router = express.Router();
const { body, query, param, validationResult } = require('express-validator');
const syncService = require('../services/sync');
const logger = require('../utils/logger');

// Middleware for validation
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

// Trigger manual sync
router.post('/trigger',
  [
    body('platforms').optional().isArray().withMessage('Platforms must be an array'),
    body('platforms.*').optional().isIn(['moodle', 'canvas']).withMessage('Invalid platform'),
    body('dataTypes').optional().isArray().withMessage('Data types must be an array'),
    body('dataTypes.*').optional().isIn(['courses', 'students', 'grades', 'submissions', 'attendance']).withMessage('Invalid data type'),
    body('incremental').optional().isBoolean().withMessage('Incremental must be a boolean'),
    body('dryRun').optional().isBoolean().withMessage('Dry run must be a boolean')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const options = {
        platforms: req.body.platforms || ['moodle', 'canvas'],
        dataTypes: req.body.dataTypes || ['courses', 'students', 'grades', 'submissions', 'attendance'],
        incremental: req.body.incremental !== false,
        dryRun: req.body.dryRun || false
      };

      logger.logApi('info', 'Manual sync triggered', {
        userId: req.user?.id,
        options
      });

      const result = await syncService.triggerSync(options);

      res.json({
        success: true,
        data: result,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, {
        operation: 'triggerSync',
        userId: req.user?.id,
        body: req.body
      });

      res.status(500).json({
        success: false,
        error: {
          code: 'SYNC_TRIGGER_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get sync status
router.get('/status', async (req, res) => {
  try {
    const status = await syncService.getSyncStatus();

    res.json({
      success: true,
      data: status,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.logError(error, { operation: 'getSyncStatus' });

    res.status(500).json({
      success: false,
      error: {
        code: 'SYNC_STATUS_FAILED',
        message: error.message
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Get sync logs
router.get('/logs',
  [
    query('platform').optional().isIn(['moodle', 'canvas']).withMessage('Invalid platform'),
    query('status').optional().isIn(['pending', 'in_progress', 'completed', 'failed']).withMessage('Invalid status'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('offset').optional().isInt({ min: 0 }).withMessage('Offset must be non-negative')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { platform, status, limit = 50, offset = 0 } = req.query;

      const db = require('../database/connection');
      let query = `
        SELECT id, platform, sync_type, status, started_at, completed_at,
               records_processed, records_success, records_failed, error_message,
               performance_metrics
        FROM sync_logs
        WHERE 1=1
      `;
      const params = [];
      let paramIndex = 1;

      if (platform) {
        query += ` AND platform = $${paramIndex++}`;
        params.push(platform);
      }

      if (status) {
        query += ` AND status = $${paramIndex++}`;
        params.push(status);
      }

      query += ` ORDER BY started_at DESC LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;
      params.push(limit, offset);

      const result = await db.query(query, params);

      // Get total count for pagination
      let countQuery = `SELECT COUNT(*) FROM sync_logs WHERE 1=1`;
      const countParams = [];
      let countParamIndex = 1;

      if (platform) {
        countQuery += ` AND platform = $${countParamIndex++}`;
        countParams.push(platform);
      }

      if (status) {
        countQuery += ` AND status = $${countParamIndex++}`;
        countParams.push(status);
      }

      const countResult = await db.query(countQuery, countParams);
      const totalCount = parseInt(countResult.rows[0].count);

      res.json({
        success: true,
        data: {
          logs: result.rows.map(log => ({
            ...log,
            performance_metrics: log.performance_metrics ? JSON.parse(log.performance_metrics) : null
          })),
          pagination: {
            total: totalCount,
            limit: parseInt(limit),
            offset: parseInt(offset),
            hasMore: parseInt(offset) + parseInt(limit) < totalCount
          }
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getSyncLogs', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'SYNC_LOGS_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get sync log details
router.get('/logs/:id',
  [
    param('id').isUUID().withMessage('Invalid sync log ID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const db = require('../database/connection');
      const query = `
        SELECT * FROM sync_logs WHERE id = $1
      `;
      const result = await db.query(query, [id]);

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'SYNC_LOG_NOT_FOUND',
            message: 'Sync log not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const log = result.rows[0];
      log.performance_metrics = log.performance_metrics ? JSON.parse(log.performance_metrics) : null;

      res.json({
        success: true,
        data: log,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getSyncLog', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'SYNC_LOG_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Cancel active sync
router.post('/cancel',
  [
    body('platform').optional().isIn(['moodle', 'canvas']).withMessage('Invalid platform')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { platform } = req.body;

      // Get current sync status
      const status = await syncService.getSyncStatus();

      if (status.activeSyncs.length === 0) {
        return res.json({
          success: true,
          data: {
            message: 'No active syncs to cancel'
          },
          timestamp: new Date().toISOString()
        });
      }

      const cancelledSyncs = [];

      // Cancel specific platform syncs or all active syncs
      for (const [syncPlatform, syncInfo] of status.activeSyncs) {
        if (!platform || syncPlatform === platform) {
          // Note: In a real implementation, you would need to add cancellation logic
          // to the sync service. This is a placeholder implementation.
          cancelledSyncs.push(syncPlatform);

          logger.logApi('info', `Sync cancellation requested for platform: ${syncPlatform}`, {
            syncId: syncInfo.syncId,
            userId: req.user?.id
          });
        }
      }

      if (cancelledSyncs.length === 0) {
        return res.json({
          success: true,
          data: {
            message: platform
              ? `No active sync found for platform: ${platform}`
              : 'No matching active syncs found'
          },
          timestamp: new Date().toISOString()
        });
      }

      res.json({
        success: true,
        data: {
          message: `Sync cancellation requested for: ${cancelledSyncs.join(', ')}`,
          cancelledSyncs
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'cancelSync', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'SYNC_CANCEL_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get sync statistics
router.get('/statistics', async (req, res) => {
  try {
    const db = require('../database/connection');

    // Get sync statistics for the last 30 days
    const query = `
      SELECT
        platform,
        status,
        COUNT(*) as count,
        AVG(EXTRACT(EPOCH FROM (completed_at - started_at))) as avg_duration_seconds,
        SUM(records_processed) as total_records_processed,
        SUM(records_success) as total_records_success,
        SUM(records_failed) as total_records_failed
      FROM sync_logs
      WHERE started_at >= NOW() - INTERVAL '30 days'
      GROUP BY platform, status
      ORDER BY platform, status
    `;

    const result = await db.query(query);

    // Get overall statistics
    const overallQuery = `
      SELECT
        COUNT(*) as total_syncs,
        COUNT(CASE WHEN status = 'completed' THEN 1 END) as successful_syncs,
        COUNT(CASE WHEN status = 'failed' THEN 1 END) as failed_syncs,
        AVG(EXTRACT(EPOCH FROM (completed_at - started_at))) as avg_duration_seconds,
        SUM(records_processed) as total_records_processed,
        SUM(records_success) as total_records_success,
        SUM(records_failed) as total_records_failed
      FROM sync_logs
      WHERE started_at >= NOW() - INTERVAL '30 days'
    `;

    const overallResult = await db.query(overallQuery);

    // Get daily sync counts for the last 7 days
    const dailyQuery = `
      SELECT
        DATE(started_at) as date,
        platform,
        COUNT(*) as sync_count,
        COUNT(CASE WHEN status = 'completed' THEN 1 END) as successful_count
      FROM sync_logs
      WHERE started_at >= NOW() - INTERVAL '7 days'
      GROUP BY DATE(started_at), platform
      ORDER BY date DESC, platform
    `;

    const dailyResult = await db.query(dailyQuery);

    const statistics = {
      overall: overallResult.rows[0] || {
        total_syncs: 0,
        successful_syncs: 0,
        failed_syncs: 0,
        avg_duration_seconds: 0,
        total_records_processed: 0,
        total_records_success: 0,
        total_records_failed: 0
      },
      byPlatform: result.rows.reduce((acc, row) => {
        if (!acc[row.platform]) {
          acc[row.platform] = {};
        }
        acc[row.platform][row.status] = {
          count: parseInt(row.count),
          avgDurationSeconds: parseFloat(row.avg_duration_seconds) || 0,
          totalRecordsProcessed: parseInt(row.total_records_processed) || 0,
          totalRecordsSuccess: parseInt(row.total_records_success) || 0,
          totalRecordsFailed: parseInt(row.total_records_failed) || 0
        };
        return acc;
      }, {}),
      daily: dailyResult.rows.map(row => ({
        date: row.date,
        platform: row.platform,
        syncCount: parseInt(row.sync_count),
        successfulCount: parseInt(row.successful_count)
      }))
    };

    res.json({
      success: true,
      data: statistics,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.logError(error, { operation: 'getSyncStatistics' });

    res.status(500).json({
      success: false,
      error: {
        code: 'SYNC_STATISTICS_FAILED',
        message: error.message
      },
      timestamp: new Date().toISOString()
    });
  }
});

module.exports = router;