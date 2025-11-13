const fs = require('fs').promises;
const path = require('path');
const db = require('./connection');
const logger = require('../utils/logger');

class MigrationRunner {
  constructor() {
    this.migrationsPath = path.join(__dirname, 'migrations');
    this.migrationsTable = 'schema_migrations';
  }

  async initialize() {
    // Create migrations table if it doesn't exist
    await db.query(`
      CREATE TABLE IF NOT EXISTS ${this.migrationsTable} (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL UNIQUE,
        executed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  async getExecutedMigrations() {
    const result = await db.query(
      `SELECT filename FROM ${this.migrationsTable} ORDER BY filename`
    );
    return new Set(result.rows.map(row => row.filename));
  }

  async getPendingMigrations() {
    const executedMigrations = await this.getExecutedMigrations();

    try {
      const files = await fs.readdir(this.migrationsPath);
      const migrationFiles = files
        .filter(file => file.endsWith('.sql'))
        .sort();

      return migrationFiles.filter(file => !executedMigrations.has(file));
    } catch (error) {
      if (error.code === 'ENOENT') {
        logger.warn('Migrations directory not found');
        return [];
      }
      throw error;
    }
  }

  async executeMigration(filename) {
    const filePath = path.join(this.migrationsPath, filename);
    const migrationSQL = await fs.readFile(filePath, 'utf8');

    logger.info(`Executing migration: ${filename}`);

    await db.transaction(async (client) => {
      // Execute the migration
      await client.query(migrationSQL);

      // Record the migration as executed
      await client.query(
        `INSERT INTO ${this.migrationsTable} (filename) VALUES ($1)`,
        [filename]
      );
    });

    logger.info(`Migration completed: ${filename}`);
  }

  async migrate() {
    logger.info('Starting database migration');

    try {
      await this.initialize();
      const pendingMigrations = await this.getPendingMigrations();

      if (pendingMigrations.length === 0) {
        logger.info('No pending migrations');
        return { success: true, migrated: 0 };
      }

      logger.info(`Found ${pendingMigrations.length} pending migrations`);

      for (const migration of pendingMigrations) {
        await this.executeMigration(migration);
      }

      logger.info(`Database migration completed successfully. Migrated ${pendingMigrations.length} files.`);

      return {
        success: true,
        migrated: pendingMigrations.length,
        migrations: pendingMigrations
      };

    } catch (error) {
      logger.error('Database migration failed:', error);
      throw error;
    }
  }

  async rollback(steps = 1) {
    logger.info(`Rolling back last ${steps} migrations`);

    try {
      await this.initialize();

      // Get last executed migrations
      const result = await db.query(
        `SELECT filename FROM ${this.migrationsTable}
         ORDER BY executed_at DESC
         LIMIT $1`,
        [steps]
      );

      if (result.rows.length === 0) {
        logger.info('No migrations to rollback');
        return { success: true, rolledBack: 0 };
      }

      for (const row of result.rows) {
        const filename = row.filename;
        const rollbackFilename = filename.replace('.sql', '_rollback.sql');
        const rollbackPath = path.join(this.migrationsPath, rollbackFilename);

        try {
          const rollbackSQL = await fs.readFile(rollbackPath, 'utf8');

          await db.transaction(async (client) => {
            await client.query(rollbackSQL);
            await client.query(
              `DELETE FROM ${this.migrationsTable} WHERE filename = $1`,
              [filename]
            );
          });

          logger.info(`Rolled back migration: ${filename}`);
        } catch (error) {
          if (error.code === 'ENOENT') {
            logger.warn(`No rollback file found for migration: ${filename}`);
          } else {
            throw error;
          }
        }
      }

      return {
        success: true,
        rolledBack: result.rows.length,
        migrations: result.rows.map(row => row.filename)
      };

    } catch (error) {
      logger.error('Migration rollback failed:', error);
      throw error;
    }
  }

  async getStatus() {
    try {
      await this.initialize();

      const executedResult = await db.query(
        `SELECT filename, executed_at FROM ${this.migrationsTable} ORDER BY filename`
      );

      const pendingMigrations = await this.getPendingMigrations();

      return {
        executed: executedResult.rows,
        pending: pendingMigrations,
        totalExecuted: executedResult.rowCount,
        totalPending: pendingMigrations.length,
        upToDate: pendingMigrations.length === 0
      };

    } catch (error) {
      logger.error('Failed to get migration status:', error);
      throw error;
    }
  }
}

// CLI execution
if (require.main === module) {
  const command = process.argv[2];
  const runner = new MigrationRunner();

  const runCommand = async () => {
    switch (command) {
      case 'up':
      case 'migrate':
        await runner.migrate();
        process.exit(0);
        break;

      case 'down':
      case 'rollback':
        const steps = parseInt(process.argv[3]) || 1;
        await runner.rollback(steps);
        process.exit(0);
        break;

      case 'status':
        const status = await runner.getStatus();
        console.log(JSON.stringify(status, null, 2));
        process.exit(0);
        break;

      default:
        console.error('Invalid command. Use: migrate, rollback, or status');
        process.exit(1);
    }
  };

  runCommand().catch(error => {
    console.error('Migration command failed:', error);
    process.exit(1);
  });
}

module.exports = MigrationRunner;