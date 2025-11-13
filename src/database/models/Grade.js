const BaseModel = require('./BaseModel');
const db = require('../connection');
const logger = require('../../utils/logger');

class GradeModel extends BaseModel {
  constructor() {
    super('grades');
  }

  async findByStudentCourse(studentId, courseId) {
    try {
      const query = `
        SELECT g.*, gi.name as assignment_name, gi.max_score, gi.category, c.title as course_title
        FROM ${this.tableName} g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        WHERE g.student_id = $1 AND gi.course_id = $2
        ORDER BY gi.due_date ASC, gi.name
      `;

      const result = await db.query(query, [studentId, courseId]);
      return result.rows.map(row => ({
        ...row,
        external_ids: this.parseJsonField(row, 'external_ids'),
        metadata: this.parseJsonField(row, 'metadata'),
        rubric_scores: this.parseJsonField(row, 'rubric_scores')
      }));
    } catch (error) {
      logger.logError(error, { operation: 'findByStudentCourse', studentId, courseId });
      throw error;
    }
  }

  async findByCourse(courseId, options = {}) {
    try {
      const { page = 1, limit = 50, studentId, assignmentId } = options;
      const offset = (page - 1) * limit;

      let whereClause = 'WHERE gi.course_id = $1';
      const params = [courseId];

      if (studentId) {
        whereClause += ` AND g.student_id = $${params.length + 1}`;
        params.push(studentId);
      }

      if (assignmentId) {
        whereClause += ` AND g.grade_item_id = $${params.length + 1}`;
        params.push(assignmentId);
      }

      const query = `
        SELECT g.*, gi.name as assignment_name, gi.max_score, gi.category,
               s.first_name, s.last_name, s.email, s.student_id,
               c.title as course_title, c.course_code
        FROM ${this.tableName} g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN students s ON g.student_id = s.id
        JOIN courses c ON gi.course_id = c.id
        ${whereClause}
        ORDER BY g.graded_at DESC, s.last_name, s.first_name
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const result = await db.query(query, [...params, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count
        FROM ${this.tableName} g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => ({
          ...row,
          external_ids: this.parseJsonField(row, 'external_ids'),
          metadata: this.parseJsonField(row, 'metadata'),
          rubric_scores: this.parseJsonField(row, 'rubric_scores')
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
      logger.logError(error, { operation: 'findByCourse', courseId, options });
      throw error;
    }
  }

  async findByStudent(studentId, options = {}) {
    try {
      const { page = 1, limit = 50, courseId, gradeStatus } = options;
      const offset = (page - 1) * limit;

      let whereClause = 'WHERE g.student_id = $1';
      const params = [studentId];

      if (courseId) {
        whereClause += ` AND gi.course_id = $${params.length + 1}`;
        params.push(courseId);
      }

      if (gradeStatus) {
        whereClause += ` AND g.grade_status = $${params.length + 1}`;
        params.push(gradeStatus);
      }

      const query = `
        SELECT g.*, gi.name as assignment_name, gi.max_score, gi.category,
               c.title as course_title, c.course_code
        FROM ${this.tableName} g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        ${whereClause}
        ORDER BY g.graded_at DESC, c.title, gi.name
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const result = await db.query(query, [...params, limit, offset]);

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as count
        FROM ${this.tableName} g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].count);

      return {
        data: result.rows.map(row => ({
          ...row,
          external_ids: this.parseJsonField(row, 'external_ids'),
          metadata: this.parseJsonField(row, 'metadata'),
          rubric_scores: this.parseJsonField(row, 'rubric_scores')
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
      logger.logError(error, { operation: 'findByStudent', studentId, options });
      throw error;
    }
  }

  async getGradesByAssignment(assignmentId, options = {}) {
    try {
      const { page = 1, limit = 50, includeStats = true } = options;
      const offset = (page - 1) * limit;

      const query = `
        SELECT g.*, s.first_name, s.last_name, s.email, s.student_id,
               gi.name as assignment_name, gi.max_score, gi.category,
               c.title as course_title, c.course_code
        FROM ${this.tableName} g
        JOIN students s ON g.student_id = s.id
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        WHERE g.grade_item_id = $1
        ORDER BY g.score DESC, s.last_name, s.first_name
        LIMIT $2 OFFSET $3
      `;

      const result = await db.query(query, [assignmentId, limit, offset]);

      // Get total count
      const countQuery = `SELECT COUNT(*) as count FROM ${this.tableName} WHERE grade_item_id = $1`;
      const countResult = await db.query(countQuery, [assignmentId]);
      const total = parseInt(countResult.rows[0].count);

      let statistics = null;
      if (includeStats && total > 0) {
        statistics = await this.getAssignmentStatistics(assignmentId);
      }

      return {
        data: result.rows.map(row => ({
          ...row,
          external_ids: this.parseJsonField(row, 'external_ids'),
          metadata: this.parseJsonField(row, 'metadata'),
          rubric_scores: this.parseJsonField(row, 'rubric_scores')
        })),
        statistics,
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
      logger.logError(error, { operation: 'getGradesByAssignment', assignmentId, options });
      throw error;
    }
  }

  async getAssignmentStatistics(assignmentId) {
    try {
      const query = `
        SELECT
          COUNT(*) as total_submissions,
          COUNT(CASE WHEN g.score IS NOT NULL THEN 1 END) as graded_submissions,
          AVG(g.score) as average_score,
          MIN(g.score) as min_score,
          MAX(g.score) as max_score,
          STDDEV(g.score) as score_stddev,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY g.score) as median_score,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.9 THEN 1 END) as excellent_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.8 THEN 1 END) as good_count,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.7 THEN 1 END) as satisfactory_count,
          COUNT(CASE WHEN g.score < gi.max_score * 0.7 THEN 1 END) as needs_improvement_count,
          COUNT(CASE WHEN g.late = true THEN 1 END) as late_submissions,
          COUNT(CASE WHEN g.missing = true THEN 1 END) as missing_submissions,
          COUNT(CASE WHEN g.excused = true THEN 1 END) as excused_submissions
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        WHERE g.grade_item_id = $1
      `;

      const result = await db.query(query, [assignmentId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getAssignmentStatistics', assignmentId });
      throw error;
    }
  }

  async getStudentGradeSummary(studentId, courseId = null) {
    try {
      let whereClause = 'WHERE g.student_id = $1';
      const params = [studentId];

      if (courseId) {
        whereClause += ' AND gi.course_id = $2';
        params.push(courseId);
      }

      const query = `
        SELECT
          COUNT(*) as total_grades,
          COUNT(CASE WHEN g.score IS NOT NULL THEN 1 END) as graded_count,
          AVG(g.score) as average_score,
          AVG(g.score / gi.max_score * 100) as average_percentage,
          MIN(g.score / gi.max_score * 100) as lowest_percentage,
          MAX(g.score / gi.max_score * 100) as highest_percentage,
          COUNT(CASE WHEN g.late = true THEN 1 END) as late_count,
          COUNT(CASE WHEN g.excused = true THEN 1 END) as excused_count,
          COUNT(CASE WHEN g.missing = true THEN 1 END) as missing_count,
          COUNT(CASE WHEN g.grade_status = 'graded' THEN 1 END) as graded_status_count
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
      `;

      const result = await db.query(query, params);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getStudentGradeSummary', studentId, courseId });
      throw error;
    }
  }

  async getCourseGradeSummary(courseId) {
    try {
      const query = `
        SELECT
          COUNT(*) as total_grades,
          COUNT(DISTINCT g.student_id) as students_with_grades,
          COUNT(DISTINCT gi.id) as assignments_with_grades,
          AVG(g.score) as average_score,
          AVG(g.score / gi.max_score * 100) as average_percentage,
          MIN(g.score / gi.max_score * 100) as lowest_percentage,
          MAX(g.score / gi.max_score * 100) as highest_percentage,
          COUNT(CASE WHEN g.late = true THEN 1 END) as late_count,
          COUNT(CASE WHEN g.excused = true THEN 1 END) as excused_count,
          COUNT(CASE WHEN g.missing = true THEN 1 END) as missing_count
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        WHERE gi.course_id = $1
      `;

      const result = await db.query(query, [courseId]);
      return result.rows[0] || null;
    } catch (error) {
      logger.logError(error, { operation: 'getCourseGradeSummary', courseId });
      throw error;
    }
  }

  async getGradeDistribution(courseId = null) {
    try {
      let whereClause = 'WHERE 1=1';
      const params = [];

      if (courseId) {
        whereClause += ' AND gi.course_id = $1';
        params.push(courseId);
      }

      const query = `
        SELECT
          CASE
            WHEN g.score / gi.max_score * 100 >= 90 THEN 'A'
            WHEN g.score / gi.max_score * 100 >= 80 THEN 'B'
            WHEN g.score / gi.max_score * 100 >= 70 THEN 'C'
            WHEN g.score / gi.max_score * 100 >= 60 THEN 'D'
            ELSE 'F'
          END as letter_grade,
          COUNT(*) as count,
          ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER(), 2) as percentage
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
        GROUP BY letter_grade
        ORDER BY letter_grade
      `;

      const result = await db.query(query, params);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'getGradeDistribution', courseId });
      throw error;
    }
  }

  async createOrUpdate(gradeData) {
    try {
      // Check if grade already exists for this student and grade item
      const existingGrade = await this.findOne({
        student_id: gradeData.student_id,
        grade_item_id: gradeData.grade_item_id
      });

      if (existingGrade) {
        // Update existing grade
        delete gradeData.student_id; // Don't update primary key
        delete gradeData.grade_item_id; // Don't update primary key
        return await this.update(existingGrade.id, gradeData);
      } else {
        return await this.create(gradeData);
      }
    } catch (error) {
      logger.logError(error, { operation: 'createOrUpdate', gradeData });
      throw error;
    }
  }

  async bulkCreateOrUpdate(gradesData) {
    try {
      if (!gradesData || gradesData.length === 0) {
        return [];
      }

      const results = [];
      for (const gradeData of gradesData) {
        const result = await this.createOrUpdate(gradeData);
        if (result) {
          results.push(result);
        }
      }

      return results;
    } catch (error) {
      logger.logError(error, { operation: 'bulkCreateOrUpdate', gradeCount: gradesData?.length });
      throw error;
    }
  }

  async getGradesByDateRange(startDate, endDate, courseId = null, studentId = null) {
    try {
      let whereClause = 'WHERE g.graded_at BETWEEN $1 AND $2';
      const params = [startDate, endDate];

      if (courseId) {
        whereClause += ' AND gi.course_id = $3';
        params.push(courseId);
      }

      if (studentId) {
        whereClause += ` AND g.student_id = $${params.length + 1}`;
        params.push(studentId);
      }

      const query = `
        SELECT g.*, gi.name as assignment_name, gi.max_score,
               s.first_name, s.last_name, s.student_id,
               c.title as course_title, c.course_code
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN students s ON g.student_id = s.id
        JOIN courses c ON gi.course_id = c.id
        ${whereClause}
        ORDER BY g.graded_at DESC, c.title, gi.name
      `;

      const result = await db.query(query, params);
      return result.rows.map(row => ({
        ...row,
        external_ids: this.parseJsonField(row, 'external_ids'),
        metadata: this.parseJsonField(row, 'metadata'),
        rubric_scores: this.parseJsonField(row, 'rubric_scores')
      }));
    } catch (error) {
      logger.logError(error, { operation: 'getGradesByDateRange', startDate, endDate, courseId, studentId });
      throw error;
    }
  }

  async getTopPerformingStudents(courseId, limit = 10) {
    try {
      const query = `
        SELECT
          s.id, s.first_name, s.last_name, s.email, s.student_id,
          AVG(g.score / gi.max_score * 100) as average_percentage,
          COUNT(*) as assignment_count,
          c.title as course_title
        FROM students s
        JOIN grades g ON s.id = g.student_id
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        WHERE gi.course_id = $1
        GROUP BY s.id, s.first_name, s.last_name, s.email, s.student_id, c.title
        HAVING COUNT(*) >= 3
        ORDER BY average_percentage DESC
        LIMIT $2
      `;

      const result = await db.query(query, [courseId, limit]);
      return result.rows;
    } catch (error) {
      logger.logError(error, { operation: 'getTopPerformingStudents', courseId, limit });
      throw error;
    }
  }
}

module.exports = new GradeModel();