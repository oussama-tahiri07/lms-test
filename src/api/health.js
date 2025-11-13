const express = require('express');
const router = express.Router();
const db = require('../database/connection');
const syncService = require('../services/sync');
const schedulerService = require('../services/scheduler');
const logger = require('../utils/logger');
const config = require('../../config');

// Basic health check
router.get('/', async (req, res) => {
  try {
    const health = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      environment: config.server.env,
      uptime: process.uptime(),
      services: {}
    };

    // Check database health
    try {
      health.services.database = await db.healthCheck();
    } catch (error) {
      health.services.database = {
        status: 'unhealthy',
        error: error.message
      };
      health.status = 'degraded';
    }

    // Check sync service health
    try {
      const syncStatus = await syncService.getSyncStatus();
      health.services.sync = {
        status: 'healthy',
        activeSyncs: syncStatus.activeSyncs.length,
        recentSyncs: syncStatus.recentSyncs.length
      };
    } catch (error) {
      health.services.sync = {
        status: 'unhealthy',
        error: error.message
      };
      health.status = 'degraded';
    }

    // Check scheduler service health
    try {
      const schedulerStatus = schedulerService.getSchedulerStatus();
      health.services.scheduler = {
        status: schedulerStatus.isRunning ? 'healthy' : 'unhealthy',
        totalTasks: schedulerStatus.totalTasks,
        enabledTasks: schedulerStatus.enabledTasks
      };
    } catch (error) {
      health.services.scheduler = {
        status: 'unhealthy',
        error: error.message
      };
      health.status = 'degraded';
    }

    // Determine overall health
    const unhealthyServices = Object.values(health.services).filter(service => service.status === 'unhealthy');
    if (unhealthyServices.length > 0) {
      health.status = 'unhealthy';
    }

    const statusCode = health.status === 'healthy' ? 200 : health.status === 'degraded' ? 200 : 503;

    res.status(statusCode).json({
      success: true,
      data: health
    });

  } catch (error) {
    logger.logError(error, { operation: 'healthCheck' });

    res.status(503).json({
      success: false,
      error: {
        code: 'HEALTH_CHECK_FAILED',
        message: 'Health check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Detailed health check
router.get('/detailed', async (req, res) => {
  try {
    const detailed = {
      timestamp: new Date().toISOString(),
      system: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        uptime: process.uptime(),
        memoryUsage: process.memoryUsage(),
        cpuUsage: process.cpuUsage()
      },
      services: {},
      configuration: {
        database: {
          host: config.database.host,
          port: config.database.port,
          database: config.database.name,
          ssl: config.database.ssl
        },
        sync: {
          intervalMinutes: config.sync.intervalMinutes,
          batchSize: config.sync.batchSize,
          retryAttempts: config.sync.retryAttempts
        },
        server: {
          environment: config.server.env,
          port: config.server.port
        }
      }
    };

    // Database details
    try {
      const dbHealth = await db.healthCheck();
      detailed.services.database = dbHealth;

      // Get table statistics
      const tableStats = await db.query(`
        SELECT
          schemaname,
          tablename,
          attname,
          n_distinct,
          correlation
        FROM pg_stats
        WHERE schemaname = 'public'
        ORDER BY tablename, attname
      `);

      detailed.services.database.tableStatistics = tableStats.rows.slice(0, 20); // Limit results

    } catch (error) {
      detailed.services.database = {
        status: 'unhealthy',
        error: error.message
      };
    }

    // Sync service details
    try {
      const syncStatus = await syncService.getSyncStatus();
      detailed.services.sync = syncStatus;

    } catch (error) {
      detailed.services.sync = {
        status: 'unhealthy',
        error: error.message
      };
    }

    // Scheduler service details
    try {
      const schedulerStatus = schedulerService.getSchedulerStatus();
      detailed.services.scheduler = schedulerStatus;

      // Get recent task history
      detailed.services.scheduler.recentExecutions = schedulerService.getTaskHistory(null, 10);

    } catch (error) {
      detailed.services.scheduler = {
        status: 'unhealthy',
        error: error.message
      };
    }

    res.json({
      success: true,
      data: detailed
    });

  } catch (error) {
    logger.logError(error, { operation: 'detailedHealthCheck' });

    res.status(503).json({
      success: false,
      error: {
        code: 'DETAILED_HEALTH_CHECK_FAILED',
        message: 'Detailed health check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Readiness probe (for Kubernetes/container orchestration)
router.get('/ready', async (req, res) => {
  try {
    // Check if all critical services are ready
    const checks = await Promise.allSettled([
      db.healthCheck()
    ]);

    const failedChecks = checks.filter(check => check.status === 'rejected');

    if (failedChecks.length === 0) {
      res.status(200).json({
        success: true,
        data: {
          status: 'ready',
          timestamp: new Date().toISOString()
        }
      });
    } else {
      res.status(503).json({
        success: false,
        error: {
          code: 'SERVICE_NOT_READY',
          message: 'One or more services are not ready'
        },
        timestamp: new Date().toISOString()
      });
    }

  } catch (error) {
    logger.logError(error, { operation: 'readinessProbe' });

    res.status(503).json({
      success: false,
      error: {
        code: 'READINESS_CHECK_FAILED',
        message: 'Readiness check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Liveness probe (for Kubernetes/container orchestration)
router.get('/live', (req, res) => {
  // Basic liveness check - if the server can respond, it's alive
  res.status(200).json({
    success: true,
    data: {
      status: 'alive',
      timestamp: new Date().toISOString(),
      uptime: process.uptime()
    }
  });
});

// Database health check
router.get('/database', async (req, res) => {
  try {
    const health = await db.healthCheck();

    res.json({
      success: true,
      data: health
    });

  } catch (error) {
    logger.logError(error, { operation: 'databaseHealthCheck' });

    res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_HEALTH_CHECK_FAILED',
        message: 'Database health check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Sync service health check
router.get('/sync', async (req, res) => {
  try {
    const status = await syncService.getSyncStatus();

    res.json({
      success: true,
      data: status
    });

  } catch (error) {
    logger.logError(error, { operation: 'syncHealthCheck' });

    res.status(503).json({
      success: false,
      error: {
        code: 'SYNC_HEALTH_CHECK_FAILED',
        message: 'Sync service health check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

// Scheduler service health check
router.get('/scheduler', (req, res) => {
  try {
    const status = schedulerService.getSchedulerStatus();
    const history = schedulerService.getTaskHistory(null, 20);

    res.json({
      success: true,
      data: {
        ...status,
        recentExecutions: history
      }
    });

  } catch (error) {
    logger.logError(error, { operation: 'schedulerHealthCheck' });

    res.status(503).json({
      success: false,
      error: {
        code: 'SCHEDULER_HEALTH_CHECK_FAILED',
        message: 'Scheduler service health check failed'
      },
      timestamp: new Date().toISOString()
    });
  }
});

module.exports = router;