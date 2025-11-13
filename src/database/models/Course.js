const BaseModel = require('./BaseModel');
const db = require('../connection');
const logger = require('../../utils/logger');

class CourseModel extends BaseModel {
  constructor() {
    super('courses');
  }

  async findByCode(courseCode) {
    try {
      const query = `SELECT * FROM ${this.tableName} WHERE course_code = $1`;
      const result = await db.query(query, [courseCode]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findByCode', courseCode });
      throw error;
    }
  }

  async findByExternalId(platform, externalId) {
    try {
      const query = `
        SELECT * FROM ${this.tableName}
        WHERE external_ids->>'${platform}' = $1
      `;
      const result = await db.query(query, [externalId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findByExternalId', platform, externalId });
      throw error;
    }
  }

  async findBySemester(semester, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT * FROM ${this.tableName}
        WHERE semester = $1
        ORDER BY start_date DESC, title
        LIMIT $2 OFFSET $3
      `;

      const result = await db.query(query, [semester, limit, offset]);

      // Get total count
      const countQuery = `SELECT COUNT(*) as count FROM ${this.tableName} WHERE semester = $1`;
      const countResult = await db.query(countQuery, [semester]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'findBySemester', semester, options });
      throw error;
    }
  }

  async findActiveCourses(options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT * FROM ${this.tableName}
        WHERE start_date <= CURRENT_DATE AND (end_date IS NULL OR end_date >= CURRENT_DATE)
        ORDER BY start_date DESC, title
        LIMIT $1 OFFSET $2
      `;

      const result = await db.query(query, [limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count FROM ${this.tableName}
        WHERE start_date <= CURRENT_DATE AND (end_date IS NULL OR end_date >= CURRENT_DATE)
      `;
      const countResult = await db.query(countQuery);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'findActiveCourses', options });
      throw error;
    }
  }

  async searchCourses(searchTerm, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT * FROM ${this.tableName}
        WHERE title ILIKE $1 OR course_code ILIKE $1 OR instructor ILIKE $1 OR description ILIKE $1
        ORDER BY title
        LIMIT $2 OFFSET $3
      `;

      const result = await db.query(query, [`%${searchTerm}%`, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count FROM ${this.tableName}
        WHERE title ILIKE $1 OR course_code ILIKE $1 OR instructor ILIKE $1 OR description ILIKE $1
      `;
      const countResult = await db.query(countQuery, [`%${searchTerm}%`]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'searchCourses', searchTerm, options });
      throw error;
    }
  }

  async getCourseStatistics(courseId) {
    try {
      const query = `
        SELECT
          COUNT(DISTINCT s.id) as enrolled_students,
          COUNT(DISTINCT gi.id) as total_assignments,
          COUNT(DISTINCT g.id) as total_grades,
          COUNT(DISTINCT sub.id) as total_submissions,
          COUNT(DISTINCT a.id) as total_attendance_records,
          AVG(g.score) as average_grade,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_count
        FROM courses c
        LEFT JOIN grades g ON EXISTS (
          SELECT 1 FROM grade_items gi WHERE gi.course_id = c.id AND gi.id = g.grade_item_id
        )
        LEFT JOIN students s ON (g.student_id = s.id OR EXISTS (
          SELECT 1 FROM attendance_records ar WHERE ar.course_id = c.id AND ar.student_id = s.id
        ))
        LEFT JOIN grade_items gi ON gi.course_id = c.id
        LEFT JOIN submissions sub ON sub.course_id = c.id
        LEFT JOIN attendance_records a ON a.course_id = c.id
        WHERE c.id = $1
        GROUP BY c.id
      `;

      const result = await db.query(query, [courseId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getCourseStatistics', courseId });
      throw error;
    }
  }

  async getCourseStudents(courseId, options = {}) {
    try {
      const { page = 1, limit = 50, active = true } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT DISTINCT s.*
        FROM students s
        LEFT JOIN grades g ON s.id = g.student_id
        LEFT JOIN grade_items gi ON g.grade_item_id = gi.id
        LEFT JOIN attendance_records a ON s.id = a.student_id
        WHERE (gi.course_id = $1 OR a.course_id = $1) AND s.active = $2
        ORDER BY s.last_name, s.first_name
        LIMIT $3 OFFSET $4
      `;

      const result = await db.query(query, [courseId, active, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(DISTINCT s.id) as count
        FROM students s
        LEFT JOIN grades g ON s.id = g.student_id
        LEFT JOIN grade_items gi ON g.grade_item_id = gi.id
        LEFT JOIN attendance_records a ON s.id = a.student_id
        WHERE (gi.course_id = $1 OR a.course_id = $1) AND s.active = $2
      `;

      const countResult = await db.query(countQuery, [courseId, active]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'getCourseStudents', courseId, options });
      throw error;
    }
  }

  async getCourseAssignments(courseId, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT gi.*
        FROM grade_items gi
        WHERE gi.course_id = $1
        ORDER BY gi.due_date ASC, gi.name
        LIMIT $2 OFFSET $3
      `;

      const result = await db.query(query, [courseId, limit, offset]);

      // Get total count
      const countQuery = `SELECT COUNT(*) as count FROM grade_items WHERE course_id = $1`;
      const countResult = await db.query(countQuery, [courseId]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => ({
          ...row,
          external_ids: this.parseJsonField(row, 'external_ids'),
          metadata: this.parseJsonField(row, 'metadata')
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'getCourseAssignments', courseId, options });
      throw error;
    }
  }

  async createOrUpdate(courseData) {
    try {
      // Check if course already exists by course code or external ID
      let existingCourse = await this.findByCode(courseData.course_code);

      if (!existingCourse && courseData.external_ids) {
        // Try to find by external ID for each platform
        for (const [platform, externalId] of Object.entries(courseData.external_ids)) {
          existingCourse = await this.findByExternalId(platform, externalId);
          if (existingCourse) break;
        }
      }

      if (existingCourse) {
        // Merge external IDs if they exist
        if (courseData.external_ids) {
          const mergedExternalIds = {
            ...existingCourse.external_ids,
            ...courseData.external_ids
          };
          courseData.external_ids = mergedExternalIds;
        }

        return await this.update(existingCourse.id, courseData);
      } else {
        return await this.create(courseData);
      }
    } catch (error) {
      logger.logError(error, { operation: 'createOrUpdate', courseData });
      throw error;
    }
  }

  async getCoursesByDateRange(startDate, endDate, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT * FROM ${this.tableName}
        WHERE start_date >= $1 AND (end_date <= $2 OR end_date IS NULL)
        ORDER BY start_date DESC, title
        LIMIT $3 OFFSET $4
      `;

      const result = await db.query(query, [startDate, endDate, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count FROM ${this.tableName}
        WHERE start_date >= $1 AND (end_date <= $2 OR end_date IS NULL)
      `;
      const countResult = await db.query(countQuery, [startDate, endDate]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'getCoursesByDateRange', startDate, endDate, options });
      throw error;
    }
  }

  async getCoursesByInstructor(instructorName, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT * FROM ${this.tableName}
        WHERE instructor ILIKE $1
        ORDER BY start_date DESC, title
        LIMIT $2 OFFSET $3
      `;

      const result = await db.query(query, [`%${instructorName}%`, limit, offset]);

      // Get total count
      const countQuery = `SELECT COUNT(*) as count FROM ${this.tableName} WHERE instructor ILIKE $1`;
      const countResult = await db.query(countQuery, [`%${instructorName}%`]);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => this.parseJsonField(row, 'external_ids')),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      logger.logError(error, { operation: 'getCoursesByInstructor', instructorName, options });
      throw error;
    }
  }

  async updateByExternalId(platform, externalId, updateData) {
    try {
      const query = `
        UPDATE ${this.tableName}
        SET data = data || $2, updated_at = CURRENT_TIMESTAMP
        WHERE external_ids->>'${platform}' = $1
        RETURNING *
      `;

      const result = await db.query(query, [externalId, JSON.stringify(updateData)]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'updateByExternalId', platform, externalId, updateData });
      throw error;
    }
  }

  async getCourseGradeDistribution(courseId) {
    try {
      const query = `
        SELECT
          gi.name as assignment_name,
          COUNT(g.id) as submission_count,
          AVG(g.score) as average_score,
          MIN(g.score) as min_score,
          MAX(g.score) as max_score,
          STDDEV(g.score) as score_stddev,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.9 THEN 1 END) as excellent_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.8 THEN 1 END) as good_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.7 THEN 1 END) as satisfactory_count,
          COUNT(CASE WHEN g.score < gi.max_score * 0.7 THEN 1 END) as needs_improvement_count
        FROM grade_items gi
        LEFT JOIN grades g ON gi.id = g.grade_item_id
        WHERE gi.course_id = $1
        GROUP BY gi.id, gi.name, gi.max_score
        ORDER BY gi.name
      `;

      const result = await db.query(query, [courseId]);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'getCourseGradeDistribution', courseId });
      throw error;
    }
  }

  async getCourseEngagementMetrics(courseId) {
    try {
      const query = `
        SELECT
          COUNT(DISTINCT s.id) as total_students,
          COUNT(DISTINCT CASE WHEN a.status = 'present' THEN a.student_id END) as present_students,
          COUNT(DISTINCT CASE WHEN a.status = 'absent' THEN a.student_id END) as absent_students,
          COUNT(DISTINCT CASE WHEN a.status = 'late' THEN a.student_id END) as late_students,
          COUNT(DISTINCT a.id) as total_attendance_records,
          COUNT(DISTINCT sub.id) as total_submissions,
          COUNT(DISTINCT CASE WHEN sub.status = 'submitted' THEN sub.student_id END) as submitting_students,
          AVG(a.session_duration) as avg_session_duration,
          AVG(a.participation_score) as avg_participation_score
        FROM courses c
        LEFT JOIN attendance_records a ON c.id = a.course_id
        LEFT JOIN submissions sub ON c.id = sub.course_id
        LEFT JOIN students s ON (a.student_id = s.id OR sub.student_id = s.id)
        WHERE c.id = $1
      `;

      const result = await db.query(query, [courseId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getCourseEngagementMetrics', courseId });
      throw error;
    }
  }
}

module.exports = new CourseModel();