const BaseModel = require('./BaseModel');
const db = require('../connection');
const logger = require('../../utils/logger');

class StudentModel extends BaseModel {
  constructor() {
    super('students');
  }

  async findByEmail(email) {
    try {
      const query = `SELECT * FROM ${this.tableName} WHERE email = $1 AND active = true`;
      const result = await db.query(query, [email]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findByEmail', email });
      throw error;
    }
  }

  async findByStudentId(studentId) {
    try {
      const query = `SELECT * FROM ${this.tableName} WHERE student_id = $1 AND active = true`;
      const result = await db.query(query, [studentId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findByStudentId', studentId });
      throw error;
    }
  }

  async findByExternalId(platform, externalId) {
    try {
      const query = `
        SELECT * FROM ${this.tableName}
        WHERE external_ids->>'${platform}' = $1 AND active = true
      `;
      const result = await db.query(query, [externalId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'findByExternalId', platform, externalId });
      throw error;
    }
  }

  async findByCourse(courseId, options = {}) {
    try {
      const { page = 1, limit = 50, active = true } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT DISTINCT s.*
        FROM ${this.tableName} s
        JOIN grades g ON s.id = g.student_id
        WHERE g.course_id = $1 AND s.active = $2
        ORDER BY s.last_name, s.first_name
        LIMIT $3 OFFSET $4
      `;

      const result = await db.query(query, [courseId, active, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(DISTINCT s.id) as count
        FROM ${this.tableName} s
        JOIN grades g ON s.id = g.student_id
        WHERE g.course_id = $1 AND s.active = $2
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
      logger.logError(error, { operation: 'findByCourse', courseId, options });
      throw error;
    }
  }

  async findByName(searchTerm, options = {}) {
    try {
      const { page = 1, limit = 50, active = true } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT *
        FROM ${this.tableName}
        WHERE (first_name ILIKE $1 OR last_name ILIKE $1 OR email ILIKE $1)
        AND active = $2
        ORDER BY last_name, first_name
        LIMIT $3 OFFSET $4
      `;

      const result = await db.query(query, [`%${searchTerm}%`, active, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count
        FROM ${this.tableName}
        WHERE (first_name ILIKE $1 OR last_name ILIKE $1 OR email ILIKE $1)
        AND active = $2
      `;

      const countResult = await db.query(countQuery, [`%${searchTerm}%`, active]);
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
      logger.logError(error, { operation: 'findByName', searchTerm, options });
      throw error;
    }
  }

  async getStudentStatistics(studentId) {
    try {
      const query = `
        SELECT
          COUNT(DISTINCT g.course_id) as courses_count,
          COUNT(DISTINCT g.grade_item_id) as assignments_count,
          COUNT(g.id) as grades_count,
          AVG(g.score) as average_score,
          MAX(g.score) as highest_score,
          MIN(g.score) as lowest_score,
          COUNT(DISTINCT a.course_id) as attendance_courses,
          COUNT(a.id) as attendance_records,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_count,
          COUNT(CASE WHEN a.status = 'late' THEN 1 END) as late_count
        FROM ${this.tableName} s
        LEFT JOIN grades g ON s.id = g.student_id
        LEFT JOIN attendance_records a ON s.id = a.student_id
        WHERE s.id = $1
        GROUP BY s.id
      `;

      const result = await db.query(query, [studentId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getStudentStatistics', studentId });
      throw error;
    }
  }

  async getStudentGrades(studentId, courseId = null, options = {}) {
    try {
      const { page = 1, limit = 50 } = options;
      const offset = (page - 1) * limit;

      let whereClause = 'WHERE g.student_id = $1';
      const params = [studentId];

      if (courseId) {
        whereClause += ' AND c.id = $2';
        params.push(courseId);
      }

      const query = `
        SELECT
          g.*,
          gi.name as assignment_name,
          gi.max_score as assignment_max_score,
          gi.category as assignment_category,
          c.title as course_title,
          c.course_code,
          g.external_ids,
          g.metadata
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        ${whereClause}
        ORDER BY g.graded_at DESC, c.title, gi.name
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const result = await db.query(query, [...params, limit, offset]);

      return result.rows.map(row => ({
        ...row,
        external_ids: this.parseJsonField(row, 'external_ids'),
        metadata: this.parseJsonField(row, 'metadata'),
        rubric_scores: this.parseJsonField(row, 'rubric_scores')
      }));
    } catch (error) {
      logger.logError(error, { operation: 'getStudentGrades', studentId, courseId, options });
      throw error;
    }
  }

  async getStudentAttendance(studentId, courseId = null, options = {}) {
    try {
      const { page = 1, limit = 50, fromDate, toDate } = options;
      const offset = (page - 1) * limit;

      let whereClause = 'WHERE a.student_id = $1';
      const params = [studentId];

      if (courseId) {
        whereClause += ' AND c.id = $2';
        params.push(courseId);
      }

      if (fromDate) {
        whereClause += ` AND a.attendance_date >= $${params.length + 1}`;
        params.push(fromDate);
      }

      if (toDate) {
        whereClause += ` AND a.attendance_date <= $${params.length + 1}`;
        params.push(toDate);
      }

      const query = `
        SELECT
          a.*,
          c.title as course_title,
          c.course_code,
          a.external_ids,
          a.metadata,
          a.engagement_indicators
        FROM attendance_records a
        JOIN courses c ON a.course_id = c.id
        ${whereClause}
        ORDER BY a.attendance_date DESC, c.title
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const result = await db.query(query, [...params, limit, offset]);

      return result.rows.map(row => ({
        ...row,
        external_ids: this.parseJsonField(row, 'external_ids'),
        metadata: this.parseJsonField(row, 'metadata'),
        engagement_indicators: this.parseJsonField(row, 'engagement_indicators')
      }));
    } catch (error) {
      logger.logError(error, { operation: 'getStudentAttendance', studentId, courseId, options });
      throw error;
    }
  }

  async createOrUpdate(studentData) {
    try {
      // Check if student already exists by email or student_id
      const existingStudent = await this.findByEmail(studentData.email) ||
                            await this.findByStudentId(studentData.student_id);

      if (existingStudent) {
        // Merge external IDs if they exist
        if (studentData.external_ids) {
          const mergedExternalIds = {
            ...existingStudent.external_ids,
            ...studentData.external_ids
          };

          // Remove the property to avoid circular reference issues
          delete studentData.external_ids;
          studentData.external_ids = mergedExternalIds;
        }

        return await this.update(existingStudent.id, studentData);
      } else {
        return await this.create(studentData);
      }
    } catch (error) {
      logger.logError(error, { operation: 'createOrUpdate', studentData });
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

  async getActiveStudentsCount() {
    try {
      const query = `SELECT COUNT(*) as count FROM ${this.tableName} WHERE active = true`;
      const result = await db.query(query);
      return parseInt(result.rows[0].count);
    } catch (error) {
      logger.logError(error, { operation: 'getActiveStudentsCount' });
      throw error;
    }
  }

  async getStudentsByEnrollmentDate(fromDate, toDate = null) {
    try {
      let query = `
        SELECT * FROM ${this.tableName}
        WHERE enrollment_date >= $1
      `;
      const params = [fromDate];

      if (toDate) {
        query += ` AND enrollment_date <= $2`;
        params.push(toDate);
      }

      query += ` ORDER BY enrollment_date DESC`;

      const result = await db.query(query, params);
      return result.rows.map(row => this.parseJsonField(row, 'external_ids'));
    } catch (error) {
      logger.logError(error, { operation: 'getStudentsByEnrollmentDate', fromDate, toDate });
      throw error;
    }
  }

  async deactivateStudent(studentId) {
    try {
      const query = `
        UPDATE ${this.tableName}
        SET active = false, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *
      `;

      const result = await db.query(query, [studentId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'deactivateStudent', studentId });
      throw error;
    }
  }

  async reactivateStudent(studentId) {
    try {
      const query = `
        UPDATE ${this.tableName}
        SET active = true, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *
      `;

      const result = await db.query(query, [studentId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'reactivateStudent', studentId });
      throw error;
    }
  }

  async getStudentPerformanceMetrics(studentId, courseId = null) {
    try {
      let whereClause = 'WHERE g.student_id = $1';
      const params = [studentId];

      if (courseId) {
        whereClause += ' AND gi.course_id = $2';
        params.push(courseId);
      }

      const query = `
        SELECT
          COUNT(*) as total_assignments,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.9 THEN 1 END) as excellent_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.8 THEN 1 END) as good_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.7 THEN 1 END) as satisfactory_count,
          COUNT(CASE WHEN g.score < gi.max_score * 0.7 THEN 1 END) as needs_improvement_count,
          AVG(g.score / gi.max_score * 100) as average_percentage,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY g.score / gi.max_score * 100) as median_percentage,
          STDDEV(g.score / gi.max_score * 100) as std_deviation
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
      `;

      const result = await db.query(query, params);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getStudentPerformanceMetrics', studentId, courseId });
      throw error;
    }
  }

  // Override parseJsonField to handle both external_ids and metadata
  parseJsonField(data, fieldName) {
    if (data[fieldName] && typeof data[fieldName] === 'string') {
      try {
        data[fieldName] = JSON.parse(data[fieldName]);
      } catch (error) {
        logger.warn(`Failed to parse JSON field ${fieldName}`, {
          table: this.tableName,
          fieldValue: data[fieldName],
          error: error.message
        });
      }
    }
    return data;
  }
}

module.exports = new StudentModel();