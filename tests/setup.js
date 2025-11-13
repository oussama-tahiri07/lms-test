const { Pool } = require('pg');
const config = require('../config');

// Test database configuration
const testConfig = {
  database: {
    ...config.database,
    database: config.database.name + '_test'
  }
};

// Create test database connection pool
const testPool = new Pool(testConfig.database);

// Test setup utilities
class TestSetup {
  static async createTestDatabase() {
    // Connect to default postgres database to create test database
    const adminPool = new Pool({
      ...config.database,
      database: 'postgres'
    });

    try {
      // Drop test database if it exists
      await adminPool.query(`DROP DATABASE IF EXISTS ${testConfig.database.database}`);

      // Create test database
      await adminPool.query(`CREATE DATABASE ${testConfig.database.database}`);

      console.log(`Test database '${testConfig.database.database}' created successfully`);
    } catch (error) {
      console.error('Failed to create test database:', error);
      throw error;
    } finally {
      await adminPool.end();
    }
  }

  static async migrateTestDatabase() {
    const fs = require('fs').promises;
    const path = require('path');

    try {
      // Read migration file
      const migrationPath = path.join(__dirname, '../src/database/migrations/001_create_schema.sql');
      const migrationSQL = await fs.readFile(migrationPath, 'utf8');

      // Execute migration
      await testPool.query(migrationSQL);

      console.log('Test database migrated successfully');
    } catch (error) {
      console.error('Failed to migrate test database:', error);
      throw error;
    }
  }

  static async cleanupTestDatabase() {
    try {
      // Connect to default postgres database to drop test database
      const adminPool = new Pool({
        ...config.database,
        database: 'postgres'
      });

      await adminPool.query(`DROP DATABASE IF EXISTS ${testConfig.database.database}`);
      await adminPool.end();

      console.log('Test database cleaned up successfully');
    } catch (error) {
      console.error('Failed to cleanup test database:', error);
      throw error;
    } finally {
      await testPool.end();
    }
  }

  static async clearTestData() {
    const tables = [
      'sync_logs',
      'oauth_tokens',
      'attendance_records',
      'submissions',
      'grades',
      'grade_items',
      'students',
      'courses',
      'lms_configurations'
    ];

    try {
      // Clear all tables in correct order to respect foreign key constraints
      for (const table of tables) {
        await testPool.query(`TRUNCATE TABLE ${table} CASCADE`);
      }

      console.log('Test data cleared successfully');
    } catch (error) {
      console.error('Failed to clear test data:', error);
      throw error;
    }
  }

  static async seedTestData() {
    try {
      // Insert test LMS configurations
      await testPool.query(`
        INSERT INTO lms_configurations (platform, name, base_url, client_id, client_secret_encrypted, redirect_uri, enabled)
        VALUES
          ('moodle', 'Test Moodle', 'https://test-moodle.example.com', 'test_moodle_client_id', 'encrypted_secret', 'http://localhost:3000/callback', true),
          ('canvas', 'Test Canvas', 'https://test-canvas.example.com', 'test_canvas_client_id', 'encrypted_secret', 'http://localhost:3000/callback', true)
      `);

      // Insert test students
      await testPool.query(`
        INSERT INTO students (id, student_id, email, first_name, last_name, external_ids, enrollment_date, active)
        VALUES
          ('550e8400-e29b-41d4-a716-446655440001', 'STU001', 'john.doe@example.com', 'John', 'Doe', '{"moodle": "123", "canvas": "456"}', '2023-09-01', true),
          ('550e8400-e29b-41d4-a716-446655440002', 'STU002', 'jane.smith@example.com', 'Jane', 'Smith', '{"moodle": "124", "canvas": "457"}', '2023-09-01', true),
          ('550e8400-e29b-41d4-a716-446655440003', 'STU003', 'bob.johnson@example.com', 'Bob', 'Johnson', '{"moodle": "125", "canvas": "458"}', '2023-09-01', true)
      `);

      // Insert test courses
      await testPool.query(`
        INSERT INTO courses (id, course_code, title, external_ids, semester, start_date, end_date, instructor)
        VALUES
          ('550e8400-e29b-41d4-a716-446655440010', 'MATH101', 'Calculus I', '{"moodle": "10", "canvas": "20"}', 'Fall 2023', '2023-09-01', '2023-12-15', 'Dr. Smith'),
          ('550e8400-e29b-41d4-a716-446655440011', 'CS101', 'Introduction to Computer Science', '{"moodle": "11", "canvas": "21"}', 'Fall 2023', '2023-09-01', '2023-12-15', 'Prof. Johnson')
      `);

      // Insert test grade items
      await testPool.query(`
        INSERT INTO grade_items (id, course_id, name, max_score, category, due_date, external_ids)
        VALUES
          ('550e8400-e29b-41d4-a716-446655440020', '550e8400-e29b-41d4-a716-446655440010', 'Midterm Exam', 100, 'Exams', '2023-10-15', '{"moodle": "101"}'),
          ('550e8400-e29b-41d4-a716-446655440021', '550e8400-e29b-41d4-a716-446655440010', 'Final Exam', 200, 'Exams', '2023-12-10', '{"moodle": "102"}'),
          ('550e8400-e29b-41d4-a716-446655440022', '550e8400-e29b-41d4-a716-446655440011', 'Assignment 1', 100, 'Assignments', '2023-09-15', '{"canvas": "201"}')
      `);

      // Insert test grades
      await testPool.query(`
        INSERT INTO grades (id, student_id, grade_item_id, score, percentage, graded_at, feedback, external_ids)
        VALUES
          ('550e8400-e29b-41d4-a716-446655440030', '550e8400-e29b-41d4-a716-446655440001', '550e8400-e29b-41d4-a716-446655440020', 85, 85.0, '2023-10-20', 'Good performance on concepts', '{"moodle": "1001"}'),
          ('550e8400-e29b-41d4-a716-446655440031', '550e8400-e29b-41d4-a716-446655440001', '550e8400-e29b-41d4-a716-446655440021', 175, 87.5, '2023-12-15', 'Excellent final exam', '{"moodle": "1002"}'),
          ('550e8400-e29b-41d4-a716-446655440032', '550e8400-e29b-41d4-a716-446655440002', '550e8400-e29b-41d4-a716-446655440020', 92, 92.0, '2023-10-20', 'Outstanding work', '{"moodle": "1003"}')
      `);

      console.log('Test data seeded successfully');
    } catch (error) {
      console.error('Failed to seed test data:', error);
      throw error;
    }
  }

  static getTestPool() {
    return testPool;
  }

  static async closeTestPool() {
    await testPool.end();
  }
}

// Global test setup and teardown
beforeAll(async () => {
  // Create and migrate test database
  await TestSetup.createTestDatabase();
  await TestSetup.migrateTestDatabase();
  console.log('Test setup completed');
});

afterAll(async () => {
  // Clean up test database
  await TestSetup.cleanupTestDatabase();
  console.log('Test teardown completed');
});

beforeEach(async () => {
  // Clear test data before each test
  await TestSetup.clearTestData();
});

module.exports = TestSetup;