const cron = require('node-cron');
const db = require('../database/connection');
const crypto = require('../utils/crypto');
const logger = require('../utils/logger');
const config = require('../../config');
const MoodleAdapter = require('../adapters/moodle');
const CanvasAdapter = require('../adapters/canvas');
const DataNormalizer = require('../normalizer');
const { AdapterError } = require('../adapters/base');

class SyncService {
  constructor() {
    this.isRunning = false;
    this.activeSyncs = new Map();
    this.scheduledTasks = new Map();
    this.adapters = {
      moodle: new MoodleAdapter(config.oauth.moodle),
      canvas: new CanvasAdapter(config.oauth.canvas)
    };
    this.normalizer = DataNormalizer;
  }

  async initialize() {
    try {
      logger.info('Initializing Sync Service');

      // Initialize database connection
      await db.initialize();

      // Resume any interrupted syncs
      await this.resumeInterruptedSyncs();

      // Start scheduled sync tasks
      this.startScheduledSyncs();

      logger.info('Sync Service initialized successfully');

    } catch (error) {
      logger.logError(error, { operation: 'syncService.initialize' });
      throw new Error('Failed to initialize Sync Service');
    }
  }

  async triggerSync(options = {}) {
    const {
      platforms = ['moodle', 'canvas'],
      dataTypes = ['courses', 'students', 'grades', 'submissions', 'attendance'],
      incremental = true,
      dryRun = false
    } = options;

    const syncId = this.generateSyncId();
    const syncLog = await this.createSyncLog(syncId, 'manual', platforms, dataTypes);

    try {
      logger.logSync('info', 'Starting manual sync', {
        syncId,
        platforms,
        dataTypes,
        incremental,
        dryRun
      });

      const results = await this.performSync(syncId, platforms, dataTypes, {
        incremental,
        dryRun,
        syncLog
      });

      await this.updateSyncLog(syncLog, 'completed', results);

      logger.logSync('info', 'Manual sync completed', {
        syncId,
        results
      });

      return {
        success: true,
        syncId,
        results
      };

    } catch (error) {
      await this.updateSyncLog(syncLog, 'failed', null, error);
      logger.logError(error, {
        syncId,
        operation: 'triggerSync'
      });
      throw error;
    }
  }

  async performSync(syncId, platforms, dataTypes, options = {}) {
    const { incremental = true, dryRun = false, syncLog } = options;
    const results = {
      platforms: {},
      summary: {
        totalProcessed: 0,
        totalSuccess: 0,
        totalFailed: 0,
        startTime: new Date(),
        endTime: null
      }
    };

    for (const platform of platforms) {
      try {
        logger.logSync('info', `Starting sync for platform: ${platform}`, {
          syncId,
          platform,
          dataTypes
        });

        const platformResult = await this.syncPlatform(
          platform,
          dataTypes,
          { incremental, dryRun, syncId }
        );

        results.platforms[platform] = platformResult;

        // Update summary
        results.summary.totalProcessed += platformResult.summary.totalProcessed;
        results.summary.totalSuccess += platformResult.summary.totalSuccess;
        results.summary.totalFailed += platformResult.summary.totalFailed;

        logger.logSync('info', `Platform sync completed: ${platform}`, {
          syncId,
          platform,
          result: platformResult.summary
        });

      } catch (error) {
        const errorMessage = `Platform sync failed for ${platform}: ${error.message}`;
        logger.logSync('error', errorMessage, {
          syncId,
          platform,
          error: error.message
        });

        results.platforms[platform] = {
          success: false,
          error: errorMessage,
          summary: { totalProcessed: 0, totalSuccess: 0, totalFailed: 1 }
        };

        results.summary.totalFailed++;
      }
    }

    results.summary.endTime = new Date();
    results.summary.duration = results.summary.endTime - results.summary.startTime;

    return results;
  }

  async syncPlatform(platform, dataTypes, options = {}) {
    const { incremental = true, dryRun = false, syncId } = options;

    // Check if platform is already syncing
    if (this.activeSyncs.has(platform)) {
      throw new Error(`Sync already in progress for platform: ${platform}`);
    }

    this.activeSyncs.set(platform, {
      syncId,
      startTime: new Date(),
      status: 'in_progress'
    });

    try {
      // Get platform configuration
      const platformConfig = await this.getPlatformConfig(platform);
      if (!platformConfig) {
        throw new Error(`No configuration found for platform: ${platform}`);
      }

      // Get access token
      const accessToken = await this.getValidAccessToken(platform);
      if (!accessToken) {
        throw new Error(`No valid access token available for platform: ${platform}`);
      }

      const adapter = this.adapters[platform];
      const result = {
        success: true,
        platform,
        dataTypes: {},
        summary: {
          totalProcessed: 0,
          totalSuccess: 0,
          totalFailed: 0
        }
      };

      // Determine sync options based on incremental flag
      const syncOptions = incremental
        ? await this.getIncrementalSyncOptions(platform, dataTypes)
        : { dataTypes };

      for (const dataType of dataTypes) {
        try {
          logger.logSync('info', `Syncing data type: ${dataType}`, {
            syncId,
            platform,
            dataType,
            incremental
          });

          const dataTypeOptions = syncOptions[dataType] || {};
          const dataTypeResult = await this.syncDataType(
            platform,
            dataType,
            adapter,
            accessToken,
            { ...dataTypeOptions, dryRun }
          );

          result.dataTypes[dataType] = dataTypeResult;
          result.summary.totalProcessed += dataTypeResult.processed || 0;
          result.summary.totalSuccess += dataTypeResult.success || 0;
          result.summary.totalFailed += dataTypeResult.failed || 0;

          logger.logSync('info', `Data type sync completed: ${dataType}`, {
            syncId,
            platform,
            dataType,
            result: dataTypeResult
          });

        } catch (error) {
          const errorMessage = `Failed to sync ${dataType}: ${error.message}`;
          logger.logSync('error', errorMessage, {
            syncId,
            platform,
            dataType,
            error: error.message
          });

          result.dataTypes[dataType] = {
            success: false,
            error: errorMessage,
            processed: 0,
            success: 0,
            failed: 1
          };

          result.summary.totalFailed++;
        }
      }

      // Update last sync time
      if (!dryRun) {
        await this.updateLastSyncTime(platform);
      }

      return result;

    } finally {
      this.activeSyncs.delete(platform);
    }
  }

  async syncDataType(platform, dataType, adapter, accessToken, options = {}) {
    const { dryRun = false, ...syncOptions } = options;
    const startTime = Date.now();

    try {
      // Extract raw data from platform
      const rawData = await this.extractRawData(adapter, dataType, accessToken, syncOptions);

      logger.logSync('info', `Raw data extracted`, {
        platform,
        dataType,
        recordCount: rawData.length,
        extractionTime: `${Date.now() - startTime}ms`
      });

      if (rawData.length === 0) {
        return {
          success: true,
          processed: 0,
          success: 0,
          failed: 0,
          message: 'No records found'
        };
      }

      // Normalize data
      const normalizedData = await this.normalizer.normalizePlatformData(
        { [dataType]: rawData },
        platform
      );

      logger.logSync('info', `Data normalized`, {
        platform,
        dataType,
        recordCount: rawData.length,
        normalizedCount: normalizedData[`${dataType}s`]?.length || 0,
        normalizationTime: `${Date.now() - startTime}ms`
      });

      if (dryRun) {
        return {
          success: true,
          processed: rawData.length,
          success: normalizedData[`${dataType}s`]?.length || 0,
          failed: 0,
          message: 'Dry run completed successfully'
        };
      }

      // Store normalized data in database
      const storageResult = await this.storeNormalizedData(
        normalizedData,
        platform,
        dataType
      );

      return {
        success: true,
        processed: rawData.length,
        success: storageResult.success || 0,
        failed: storageResult.failed || 0,
        storageStats: storageResult
      };

    } catch (error) {
      logger.logError(error, {
        platform,
        dataType,
        operation: 'syncDataType'
      });

      if (error instanceof AdapterError) {
        throw new Error(`Platform adapter error: ${error.message}`);
      }

      throw error;
    }
  }

  async extractRawData(adapter, dataType, accessToken, options = {}) {
    switch (dataType) {
      case 'courses':
        return await adapter.getCourses(options, accessToken);
      case 'students':
        return await adapter.getStudents(options, accessToken);
      case 'grades':
        return await adapter.getGrades(options, accessToken);
      case 'submissions':
        return await adapter.getSubmissions(options, accessToken);
      case 'attendance':
        return await adapter.getAttendance(options, accessToken);
      default:
        throw new Error(`Unsupported data type: ${dataType}`);
    }
  }

  async storeNormalizedData(normalizedData, platform, dataType) {
    const tableName = this.getTableName(dataType);
    const records = normalizedData[`${tableName}s`] || [];

    if (records.length === 0) {
      return { success: 0, failed: 0, duplicates: 0 };
    }

    try {
      // Process records in batches
      const batchSize = config.sync.batchSize;
      let successCount = 0;
      let failedCount = 0;
      let duplicateCount = 0;

      for (let i = 0; i < records.length; i += batchSize) {
        const batch = records.slice(i, i + batchSize);

        try {
          const batchResult = await this.storeBatch(tableName, batch, platform);
          successCount += batchResult.success;
          failedCount += batchResult.failed;
          duplicateCount += batchResult.duplicates || 0;

        } catch (error) {
          logger.logSync('error', `Batch storage failed`, {
            platform,
            dataType,
            batchIndex: Math.floor(i / batchSize),
            error: error.message
          });
          failedCount += batch.length;
        }
      }

      logger.logSync('info', `Data storage completed`, {
        platform,
        dataType,
        totalRecords: records.length,
        successCount,
        failedCount,
        duplicateCount
      });

      return {
        success: successCount,
        failed: failedCount,
        duplicates: duplicateCount
      };

    } catch (error) {
      logger.logError(error, {
        platform,
        dataType,
        operation: 'storeNormalizedData'
      });
      throw error;
    }
  }

  async storeBatch(tableName, records, platform) {
    const tableMapping = {
      student: 'students',
      course: 'courses',
      grade: 'grades',
      submission: 'submissions',
      attendance: 'attendance_records'
    };

    const actualTable = tableMapping[tableName] || `${tableName}s`;

    return await db.transaction(async (client) => {
      let successCount = 0;
      let duplicateCount = 0;

      for (const record of records) {
        try {
          // Check if record already exists (based on external IDs)
          const existingRecord = await this.findExistingRecord(
            client,
            actualTable,
            record.externalIds
          );

          if (existingRecord) {
            // Update existing record
            await this.updateRecord(client, actualTable, existingRecord.id, record);
            duplicateCount++;
          } else {
            // Insert new record
            await this.insertRecord(client, actualTable, record);
            successCount++;
          }

        } catch (error) {
          logger.logSync('warn', `Failed to store record`, {
            table: actualTable,
            recordId: record.id,
            error: error.message
          });
          throw error;
        }
      }

      return {
        success: successCount,
        failed: 0,
        duplicates: duplicateCount
      };
    });
  }

  async findExistingRecord(client, table, externalIds) {
    // Build WHERE clause to check for existing records by external IDs
    const conditions = [];
    const values = [];

    Object.entries(externalIds).forEach(([platform, externalId]) => {
      if (externalId) {
        conditions.push(`external_ids->>'${platform}' = $${values.length + 1}`);
        values.push(externalId);
      }
    });

    if (conditions.length === 0) {
      return null;
    }

    const query = `SELECT id FROM ${table} WHERE ${conditions.join(' OR ')} LIMIT 1`;
    const result = await client.query(query, values);

    return result.rows[0] || null;
  }

  async insertRecord(client, table, record) {
    const columns = Object.keys(record).filter(key => key !== 'metadata');
    const values = Object.values(record).filter((_, index) => columns.includes(Object.keys(record)[index]));
    const placeholders = values.map((_, index) => `$${index + 1}`).join(', ');

    const query = `INSERT INTO ${table} (${columns.join(', ')}, metadata) VALUES (${placeholders}, $${values.length + 1}) RETURNING id`;
    await client.query(query, [...values, JSON.stringify(record.metadata)]);
  }

  async updateRecord(client, table, id, record) {
    const columns = Object.keys(record).filter(key => key !== 'id' && key !== 'metadata');
    const setClause = columns.map((col, index) => `${col} = $${index + 2}`).join(', ');
    const values = [id, ...columns.map(col => record[col])];

    const query = `UPDATE ${table} SET ${setClause}, updated_at = CURRENT_TIMESTAMP, metadata = $${values.length + 1} WHERE id = $1`;
    await client.query(query, [...values, JSON.stringify(record.metadata)]);
  }

  getTableName(dataType) {
    const mapping = {
      courses: 'course',
      students: 'student',
      grades: 'grade',
      submissions: 'submission',
      attendance: 'attendance'
    };

    return mapping[dataType] || dataType;
  }

  async getPlatformConfig(platform) {
    const query = `SELECT * FROM lms_configurations WHERE platform = $1 AND enabled = true`;
    const result = await db.query(query, [platform]);
    return result.rows[0] || null;
  }

  async getValidAccessToken(platform) {
    // Get OAuth tokens from database
    const query = `
      SELECT access_token_encrypted, refresh_token_encrypted, expires_at
      FROM oauth_tokens ot
      JOIN lms_configurations lc ON ot.configuration_id = lc.id
      WHERE lc.platform = $1
      ORDER BY ot.updated_at DESC
      LIMIT 1
    `;
    const result = await db.query(query, [platform]);

    if (result.rows.length === 0) {
      return null;
    }

    const tokenData = result.rows[0];

    // Decrypt tokens
    let accessToken, refreshToken;
    try {
      accessToken = crypto.decryptOAuthToken(tokenData.access_token_encrypted);
      refreshToken = tokenData.refresh_token_encrypted
        ? crypto.decryptOAuthToken(tokenData.refresh_token_encrypted)
        : null;
    } catch (error) {
      logger.logError(error, { platform, operation: 'decryptToken' });
      return null;
    }

    // Check if token is expired and refresh if needed
    if (new Date() >= new Date(tokenData.expires_at)) {
      if (refreshToken) {
        try {
          const refreshedToken = await this.refreshAccessToken(platform, refreshToken);
          return refreshedToken.access_token;
        } catch (error) {
          logger.logError(error, { platform, operation: 'refreshAccessToken' });
          return null;
        }
      } else {
        logger.logSync('warn', 'Access token expired and no refresh token available', {
          platform
        });
        return null;
      }
    }

    return accessToken;
  }

  async refreshAccessToken(platform, refreshToken) {
    const oauth2 = require('../auth/oauth2');
    const moodleAuth = require('../auth/moodle');
    const canvasAuth = require('../auth/canvas');

    let tokenData;
    if (platform === 'moodle') {
      tokenData = await moodleAuth.refreshToken(refreshToken);
    } else if (platform === 'canvas') {
      tokenData = await canvasAuth.refreshToken(refreshToken);
    } else {
      throw new Error(`Unsupported platform: ${platform}`);
    }

    // Store refreshed tokens in database
    await this.storeTokens(platform, tokenData);

    return tokenData;
  }

  async storeTokens(platform, tokenData) {
    const encryptedAccessToken = crypto.encryptOAuthToken(tokenData);
    const encryptedRefreshToken = tokenData.refresh_token
      ? crypto.encryptOAuthToken({ refresh_token: tokenData.refresh_token })
      : null;

    await db.query(`
      INSERT INTO oauth_tokens (platform, access_token_encrypted, refresh_token_encrypted, token_type, expires_at, scope, configuration_id)
      VALUES ($1, $2, $3, $4, $5, $6, (SELECT id FROM lms_configurations WHERE platform = $1 LIMIT 1))
      ON CONFLICT (configuration_id) DO UPDATE SET
        access_token_encrypted = EXCLUDED.access_token_encrypted,
        refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
        expires_at = EXCLUDED.expires_at,
        updated_at = CURRENT_TIMESTAMP
    `, [
      platform,
      encryptedAccessToken,
      encryptedRefreshToken,
      tokenData.token_type || 'Bearer',
      tokenData.expires_at,
      tokenData.scope
    ]);
  }

  async getIncrementalSyncOptions(platform, dataTypes) {
    const options = {};

    for (const dataType of dataTypes) {
      const lastSync = await this.getLastSyncTime(platform, dataType);
      options[dataType] = {
        since: lastSync
      };
    }

    return options;
  }

  async getLastSyncTime(platform, dataType) {
    const query = `
      SELECT MAX(completed_at) as last_sync
      FROM sync_logs
      WHERE platform = $1 AND sync_type = $2 AND status = 'completed'
    `;
    const result = await db.query(query, [platform, dataType]);
    return result.rows[0]?.last_sync || null;
  }

  async updateLastSyncTime(platform) {
    const query = `
      UPDATE lms_configurations
      SET last_sync_at = CURRENT_TIMESTAMP
      WHERE platform = $1
    `;
    await db.query(query, [platform]);
  }

  async createSyncLog(syncId, syncType, platforms, dataTypes) {
    const query = `
      INSERT INTO sync_logs (id, platform, sync_type, status, started_at, performance_metrics)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;

    const metrics = {
      platforms,
      dataTypes,
      startTime: new Date().toISOString()
    };

    const result = await db.query(query, [
      syncId,
      platforms[0], // Primary platform for the log entry
      syncType,
      'in_progress',
      new Date(),
      JSON.stringify(metrics)
    ]);

    return result.rows[0];
  }

  async updateSyncLog(syncLog, status, results, error = null) {
    const query = `
      UPDATE sync_logs
      SET status = $2, completed_at = $3, records_processed = $4,
          records_success = $5, records_failed = $6, error_message = $7,
          performance_metrics = $8
      WHERE id = $1
    `;

    let totalProcessed = 0;
    let totalSuccess = 0;
    let totalFailed = 0;

    if (results && results.platforms) {
      Object.values(results.platforms).forEach(platformResult => {
        if (platformResult.summary) {
          totalProcessed += platformResult.summary.totalProcessed;
          totalSuccess += platformResult.summary.totalSuccess;
          totalFailed += platformResult.summary.totalFailed;
        }
      });
    }

    const performanceMetrics = {
      ...(syncLog.performance_metrics ? JSON.parse(syncLog.performance_metrics) : {}),
      endTime: new Date().toISOString(),
      duration: Date.now() - (syncLog.started_at?.getTime() || Date.now()),
      results
    };

    await db.query(query, [
      syncLog.id,
      status,
      new Date(),
      totalProcessed,
      totalSuccess,
      totalFailed,
      error?.message || null,
      JSON.stringify(performanceMetrics)
    ]);
  }

  async resumeInterruptedSyncs() {
    const query = `
      SELECT * FROM sync_logs
      WHERE status = 'in_progress'
      AND started_at < NOW() - INTERVAL '1 hour'
    `;
    const result = await db.query(query);

    for (const log of result.rows) {
      await this.updateSyncLog(log, 'failed', null, new Error('Sync interrupted due to timeout'));
      logger.logSync('warn', 'Interrupted sync marked as failed', {
        syncId: log.id,
        platform: log.platform,
        syncType: log.sync_type
      });
    }
  }

  startScheduledSyncs() {
    // Schedule sync based on configuration
    const intervalMinutes = config.sync.intervalMinutes;

    if (intervalMinutes > 0) {
      const cronExpression = `*/${intervalMinutes} * * * *`; // Every N minutes

      const task = cron.schedule(cronExpression, async () => {
        try {
          logger.logSync('info', 'Starting scheduled sync');
          await this.triggerSync({
            platforms: ['moodle', 'canvas'],
            incremental: true
          });
        } catch (error) {
          logger.logError(error, { operation: 'scheduledSync' });
        }
      }, {
        scheduled: false
      });

      task.start();
      this.scheduledTasks.set('main', task);

      logger.logSync('info', `Scheduled sync task started with interval: ${intervalMinutes} minutes`);
    }
  }

  async getSyncStatus() {
    const query = `
      SELECT platform, status, started_at, completed_at, records_processed, records_failed
      FROM sync_logs
      ORDER BY started_at DESC
      LIMIT 10
    `;
    const result = await db.query(query);

    return {
      activeSyncs: Array.from(this.activeSyncs.entries()).map(([platform, sync]) => ({
        platform,
        ...sync
      })),
      recentSyncs: result.rows,
      scheduledTasksActive: this.scheduledTasks.size > 0
    };
  }

  generateSyncId() {
    return crypto.generateUUID();
  }

  async shutdown() {
    logger.info('Shutting down Sync Service');

    // Stop scheduled tasks
    this.scheduledTasks.forEach(task => {
      task.stop();
    });
    this.scheduledTasks.clear();

    // Wait for active syncs to complete (with timeout)
    const timeout = 30000; // 30 seconds
    const startTime = Date.now();

    while (this.activeSyncs.size > 0 && (Date.now() - startTime) < timeout) {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    if (this.activeSyncs.size > 0) {
      logger.warn('Some syncs are still running during shutdown', {
        activeSyncs: Array.from(this.activeSyncs.keys())
      });
    }

    logger.info('Sync Service shutdown completed');
  }
}

module.exports = new SyncService();