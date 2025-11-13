const cron = require('node-cron');
const logger = require('../utils/logger');
const config = require('../../config');
const syncService = require('./sync');

class SchedulerService {
  constructor() {
    this.tasks = new Map();
    this.isRunning = false;
    this.taskHistory = [];
    this.maxHistorySize = 100;
  }

  initialize() {
    logger.info('Initializing Scheduler Service');
    this.isRunning = true;

    // Register default scheduled tasks
    this.registerDefaultTasks();

    logger.info('Scheduler Service initialized');
  }

  registerDefaultTasks() {
    // Main data sync task
    this.registerTask('main-sync', {
      schedule: this.cronFromMinutes(config.sync.intervalMinutes),
      handler: async () => {
        try {
          logger.info('Running scheduled main sync');
          await syncService.triggerSync({
            platforms: ['moodle', 'canvas'],
            dataTypes: ['courses', 'students', 'grades', 'submissions', 'attendance'],
            incremental: true
          });
        } catch (error) {
          logger.logError(error, { operation: 'scheduledMainSync' });
        }
      },
      description: 'Main data synchronization task'
    });

    // Health check task
    this.registerTask('health-check', {
      schedule: '*/5 * * * *', // Every 5 minutes
      handler: async () => {
        try {
          await this.performHealthCheck();
        } catch (error) {
          logger.logError(error, { operation: 'scheduledHealthCheck' });
        }
      },
      description: 'System health check'
    });

    // Database cleanup task
    this.registerTask('database-cleanup', {
      schedule: '0 2 * * *', // Daily at 2 AM
      handler: async () => {
        try {
          await this.performDatabaseCleanup();
        } catch (error) {
          logger.logError(error, { operation: 'scheduledDatabaseCleanup' });
        }
      },
      description: 'Database maintenance and cleanup'
    });

    // Token refresh task
    this.registerTask('token-refresh', {
      schedule: '0 */6 * * *', // Every 6 hours
      handler: async () => {
        try {
          await this.checkAndRefreshTokens();
        } catch (error) {
          logger.logError(error, { operation: 'scheduledTokenRefresh' });
        }
      },
      description: 'Check and refresh OAuth tokens'
    });
  }

  registerTask(name, options = {}) {
    const {
      schedule,
      handler,
      enabled = true,
      timezone = 'UTC',
      description = '',
      maxRetries = 3,
      retryDelay = 60000 // 1 minute
    } = options;

    if (!schedule || !handler) {
      throw new Error('Task schedule and handler are required');
    }

    // Validate cron expression
    if (!cron.validate(schedule)) {
      throw new Error(`Invalid cron expression: ${schedule}`);
    }

    // Stop existing task if it exists
    if (this.tasks.has(name)) {
      this.stopTask(name);
    }

    const task = {
      name,
      schedule,
      handler,
      enabled,
      timezone,
      description,
      maxRetries,
      retryDelay,
      cronJob: null,
      lastRun: null,
      nextRun: null,
      runCount: 0,
      failureCount: 0,
      lastError: null,
      createdAt: new Date()
    };

    // Create cron job
    const cronJob = cron.schedule(schedule, async () => {
      await this.executeTask(name);
    }, {
      scheduled: false,
      timezone
    });

    task.cronJob = cronJob;

    // Calculate next run time
    task.nextRun = this.getNextRunTime(schedule);

    this.tasks.set(name, task);

    if (enabled) {
      task.cronJob.start();
      logger.info(`Task '${name}' scheduled`, {
        schedule,
        nextRun: task.nextRun,
        description
      });
    }

    return task;
  }

  async executeTask(name) {
    const task = this.tasks.get(name);
    if (!task || !task.enabled) {
      return;
    }

    const executionId = this.generateExecutionId();
    const startTime = new Date();

    logger.info(`Executing task: ${name}`, {
      executionId,
      taskName: name,
      schedule: task.schedule
    });

    try {
      task.lastRun = startTime;
      task.runCount++;

      // Execute the handler with timeout
      const timeout = 30 * 60 * 1000; // 30 minutes
      const result = await this.executeWithTimeout(task.handler, timeout, task.name);

      const endTime = new Date();
      const duration = endTime - startTime;

      // Record successful execution
      this.recordTaskExecution(name, {
        executionId,
        status: 'success',
        startTime,
        endTime,
        duration,
        result
      });

      task.lastError = null;

      logger.info(`Task completed successfully: ${name}`, {
        executionId,
        duration: `${duration}ms`
      });

      // Update next run time
      task.nextRun = this.getNextRunTime(task.schedule);

    } catch (error) {
      const endTime = new Date();
      const duration = endTime - startTime;

      logger.logError(error, {
        executionId,
        taskName: name,
        duration: `${duration}ms`
      });

      // Record failed execution
      this.recordTaskExecution(name, {
        executionId,
        status: 'error',
        startTime,
        endTime,
        duration,
        error: error.message
      });

      task.failureCount++;
      task.lastError = {
        message: error.message,
        timestamp: new Date(),
        executionId
      };

      // Retry logic
      if (task.failureCount <= task.maxRetries) {
        logger.info(`Retrying task: ${name}`, {
          executionId,
          attempt: task.failureCount,
          maxRetries: task.maxRetries,
          retryDelay: `${task.retryDelay}ms`
        });

        setTimeout(async () => {
          try {
            await this.executeTask(name);
          } catch (retryError) {
            logger.logError(retryError, {
              taskName: name,
              executionId: `${executionId}-retry`
            });
          }
        }, task.retryDelay * Math.pow(2, task.failureCount - 1)); // Exponential backoff
      } else {
        logger.error(`Task failed after maximum retries: ${name}`, {
          executionId,
          maxRetries: task.maxRetries,
          totalFailures: task.failureCount
        });

        // Disable task after max retries
        task.enabled = false;
        if (task.cronJob) {
          task.cronJob.stop();
        }
      }
    }
  }

  async executeWithTimeout(handler, timeout, taskName) {
    return new Promise(async (resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(new Error(`Task '${taskName}' timed out after ${timeout}ms`));
      }, timeout);

      try {
        const result = await handler();
        clearTimeout(timeoutId);
        resolve(result);
      } catch (error) {
        clearTimeout(timeoutId);
        reject(error);
      }
    });
  }

  recordTaskExecution(taskName, execution) {
    const record = {
      taskName,
      ...execution,
      timestamp: new Date()
    };

    // Add to history
    this.taskHistory.unshift(record);

    // Trim history if it exceeds max size
    if (this.taskHistory.length > this.maxHistorySize) {
      this.taskHistory = this.taskHistory.slice(0, this.maxHistorySize);
    }

    // Log to database
    this.logTaskExecutionToDatabase(record);
  }

  async logTaskExecutionToDatabase(execution) {
    const db = require('../database/connection');

    try {
      const query = `
        INSERT INTO task_executions (task_name, execution_id, status, start_time, end_time, duration, error_message, result_data)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `;

      await db.query(query, [
        execution.taskName,
        execution.executionId,
        execution.status,
        execution.startTime,
        execution.endTime,
        execution.duration,
        execution.error || null,
        execution.result ? JSON.stringify(execution.result) : null
      ]);

    } catch (error) {
      logger.logError(error, {
        operation: 'logTaskExecutionToDatabase',
        taskName: execution.taskName
      });
    }
  }

  startTask(name) {
    const task = this.tasks.get(name);
    if (!task) {
      throw new Error(`Task not found: ${name}`);
    }

    if (task.enabled && task.cronJob) {
      throw new Error(`Task '${name}' is already running`);
    }

    task.enabled = true;
    if (task.cronJob) {
      task.cronJob.start();
    }

    logger.info(`Task started: ${name}`);

    return task;
  }

  stopTask(name) {
    const task = this.tasks.get(name);
    if (!task) {
      throw new Error(`Task not found: ${name}`);
    }

    task.enabled = false;
    if (task.cronJob) {
      task.cronJob.stop();
    }

    logger.info(`Task stopped: ${name}`);

    return task;
  }

  removeTask(name) {
    const task = this.tasks.get(name);
    if (!task) {
      throw new Error(`Task not found: ${name}`);
    }

    this.stopTask(name);
    this.tasks.delete(name);

    logger.info(`Task removed: ${name}`);

    return task;
  }

  updateTask(name, updates) {
    const task = this.tasks.get(name);
    if (!task) {
      throw new Error(`Task not found: ${name}`);
    }

    // Apply updates
    Object.assign(task, updates);

    // Update cron job if schedule changed
    if (updates.schedule && task.cronJob) {
      task.cronJob.stop();
      task.cronJob = cron.schedule(updates.schedule, async () => {
        await this.executeTask(name);
      }, {
        scheduled: task.enabled,
        timezone: task.timezone
      });

      if (task.enabled) {
        task.cronJob.start();
      }

      task.nextRun = this.getNextRunTime(updates.schedule);
    }

    logger.info(`Task updated: ${name}`, updates);

    return task;
  }

  getTask(name) {
    return this.tasks.get(name) || null;
  }

  getAllTasks() {
    return Array.from(this.tasks.values());
  }

  getTaskHistory(taskName = null, limit = 50) {
    let history = this.taskHistory;

    if (taskName) {
      history = history.filter(record => record.taskName === taskName);
    }

    return history.slice(0, limit);
  }

  getNextRunTime(cronExpression) {
    // This is a simplified calculation - in production you might want to use a more robust library
    try {
      const task = cron.schedule(cronExpression, () => {}, { scheduled: false });
      // Note: This is a simplified approach. In a real implementation,
      // you might want to use a library like 'cron-parser' for accurate next run times
      return new Date(Date.now() + 60000); // Placeholder - actual calculation needed
    } catch (error) {
      logger.warn(`Failed to calculate next run time for: ${cronExpression}`, {
        error: error.message
      });
      return null;
    }
  }

  cronFromMinutes(minutes) {
    if (minutes < 1) return '0 * * * *'; // Every hour
    if (minutes < 60) return `*/${minutes} * * * *`; // Every N minutes
    if (minutes < 1440) return `0 */${Math.floor(minutes / 60)} * * *`; // Every N hours
    return `0 0 */${Math.floor(minutes / 1440)} * *`; // Every N days
  }

  async performHealthCheck() {
    logger.debug('Performing scheduled health check');

    const health = {
      timestamp: new Date(),
      tasks: {},
      system: {}
    };

    // Check task status
    for (const [name, task] of this.tasks) {
      health.tasks[name] = {
        enabled: task.enabled,
        lastRun: task.lastRun,
        nextRun: task.nextRun,
        failureCount: task.failureCount,
        lastError: task.lastError
      };
    }

    // Check system health
    try {
      const db = require('../database/connection');
      health.system.database = await db.healthCheck();
    } catch (error) {
      health.system.database = {
        status: 'unhealthy',
        error: error.message
      };
    }

    // Log health status
    if (Object.values(health.tasks).some(task => task.failureCount > 3)) {
      logger.warn('Some tasks have high failure rates', health);
    }

    logger.debug('Health check completed', health);
  }

  async performDatabaseCleanup() {
    logger.info('Performing scheduled database cleanup');

    const db = require('../database/connection');

    try {
      // Clean up old sync logs (keep last 30 days)
      await db.query(`
        DELETE FROM sync_logs
        WHERE created_at < NOW() - INTERVAL '30 days'
      `);

      // Clean up old task executions (keep last 7 days)
      await db.query(`
        DELETE FROM task_executions
        WHERE start_time < NOW() - INTERVAL '7 days'
      `);

      // Update table statistics
      await db.query('ANALYZE');

      logger.info('Database cleanup completed');

    } catch (error) {
      logger.logError(error, { operation: 'databaseCleanup' });
      throw error;
    }
  }

  async checkAndRefreshTokens() {
    logger.info('Checking and refreshing OAuth tokens');

    const db = require('../database/connection');

    try {
      // Get tokens that expire within the next 24 hours
      const query = `
        SELECT lc.platform, ot.access_token_encrypted, ot.refresh_token_encrypted, ot.expires_at
        FROM oauth_tokens ot
        JOIN lms_configurations lc ON ot.configuration_id = lc.id
        WHERE ot.expires_at <= NOW() + INTERVAL '24 hours'
        AND lc.enabled = true
      `;

      const result = await db.query(query);

      for (const token of result.rows) {
        try {
          await syncService.refreshAccessToken(token.platform, null);
          logger.info(`Token refreshed for platform: ${token.platform}`);
        } catch (error) {
          logger.logError(error, {
            operation: 'checkAndRefreshTokens',
            platform: token.platform
          });
        }
      }

      logger.info('Token refresh check completed');

    } catch (error) {
      logger.logError(error, { operation: 'checkAndRefreshTokens' });
      throw error;
    }
  }

  async shutdown() {
    logger.info('Shutting down Scheduler Service');

    this.isRunning = false;

    // Stop all scheduled tasks
    for (const [name, task] of this.tasks) {
      if (task.cronJob) {
        task.cronJob.stop();
      }
    }

    this.tasks.clear();

    logger.info('Scheduler Service shutdown completed');
  }

  generateExecutionId() {
    return `exec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  getSchedulerStatus() {
    return {
      isRunning: this.isRunning,
      totalTasks: this.tasks.size,
      enabledTasks: Array.from(this.tasks.values()).filter(task => task.enabled).length,
      disabledTasks: Array.from(this.tasks.values()).filter(task => !task.enabled).length,
      tasks: Array.from(this.tasks.entries()).map(([name, task]) => ({
        name,
        enabled: task.enabled,
        schedule: task.schedule,
        nextRun: task.nextRun,
        lastRun: task.lastRun,
        runCount: task.runCount,
        failureCount: task.failureCount,
        description: task.description
      }))
    };
  }
}

module.exports = new SchedulerService();