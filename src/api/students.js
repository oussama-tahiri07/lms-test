const express = require('express');
const router = express.Router();
const { query, param } = require('express-validator');
const db = require('../database/connection');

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

// Get all students with pagination and filtering
router.get('/',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('search').optional().isString().withMessage('Search must be a string'),
    query('active').optional().isBoolean().withMessage('Active must be a boolean'),
    query('course').optional().isUUID().withMessage('Course must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        page = 1,
        limit = 50,
        search,
        active,
        course
      } = req.query;

      let query = `
        SELECT s.id, s.student_id, s.email, s.first_name, s.last_name,
               s.active, s.enrollment_date, s.external_ids, s.metadata,
               s.created_at, s.updated_at
        FROM students s
        WHERE 1=1
      `;
      const params = [];
      let paramIndex = 1;

      if (search) {
        query += ` AND (s.first_name ILIKE $${paramIndex++} OR s.last_name ILIKE $${paramIndex++} OR s.email ILIKE $${paramIndex++} OR s.student_id ILIKE $${paramIndex++})`;
        const searchPattern = `%${search}%`;
        params.push(searchPattern, searchPattern, searchPattern, searchPattern);
      }

      if (active !== undefined) {
        query += ` AND s.active = $${paramIndex++}`;
        params.push(active === 'true');
      }

      if (course) {
        query += ` AND EXISTS (
          SELECT 1 FROM grades g
          WHERE g.student_id = s.id AND g.course_id = $${paramIndex++}
        )`;
        params.push(course);
      }

      // Count total records
      const countQuery = query.replace(/SELECT\s+.*?\s+FROM/, 'SELECT COUNT(*) FROM');
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].count);

      // Add pagination
      const offset = (parseInt(page) - 1) * parseInt(limit);
      query += ` ORDER BY s.last_name, s.first_name LIMIT $${paramIndex++} OFFSET $${paramIndex++}`;
      params.push(parseInt(limit), offset);

      const result = await db.query(query, params);

      res.json({
        success: true,
        data: result.rows.map(row => ({
          ...row,
          external_ids: row.external_ids,
          metadata: row.metadata
        })),
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          totalPages: Math.ceil(total / parseInt(limit)),
          hasNext: parseInt(page) * parseInt(limit) < total,
          hasPrev: parseInt(page) > 1
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const logger = require('../utils/logger');
      logger.logError(error, { operation: 'getStudents', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENTS_FETCH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get specific student by ID
router.get('/:id',
  [
    param('id').isUUID().withMessage('Student ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const query = `
        SELECT s.*,
               COUNT(DISTINCT g.course_id) as course_count,
               COUNT(DISTINCT g.id) as grade_count,
               AVG(g.score) as average_score
        FROM students s
        LEFT JOIN grades g ON s.id = g.student_id
        WHERE s.id = $1
        GROUP BY s.id
      `;

      const result = await db.query(query, [id]);

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'STUDENT_NOT_FOUND',
            message: 'Student not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const student = result.rows[0];
      student.external_ids = student.external_ids;
      student.metadata = student.metadata;
      student.course_count = parseInt(student.course_count);
      student.grade_count = parseInt(student.grade_count);
      student.average_score = student.average_score ? parseFloat(student.average_score) : null;

      res.json({
        success: true,
        data: student,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const logger = require('../utils/logger');
      logger.logError(error, { operation: 'getStudent', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENT_FETCH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get student's grades
router.get('/:id/grades',
  [
    param('id').isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course must be a valid UUID'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { course, limit = 50 } = req.query;

      let query = `
        SELECT g.*, gi.name as grade_item_name, gi.max_score,
               c.title as course_title, c.course_code
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        JOIN courses c ON gi.course_id = c.id
        WHERE g.student_id = $1
      `;
      const params = [id];
      let paramIndex = 2;

      if (course) {
        query += ` AND c.id = $${paramIndex++}`;
        params.push(course);
      }

      query += ` ORDER BY g.graded_at DESC, c.title, gi.name LIMIT $${paramIndex}`;
      params.push(parseInt(limit));

      const result = await db.query(query, params);

      res.json({
        success: true,
        data: result.rows.map(row => ({
          ...row,
          external_ids: row.external_ids,
          metadata: row.metadata,
          rubric_scores: row.rubric_scores
        })),
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const logger = require('../utils/logger');
      logger.logError(error, { operation: 'getStudentGrades', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENT_GRADES_FETCH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get student's attendance records
router.get('/:id/attendance',
  [
    param('id').isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course must be a valid UUID'),
    query('fromDate').optional().isISO8601().withMessage('From date must be a valid date'),
    query('toDate').optional().isISO8601().withMessage('To date must be a valid date'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { course, fromDate, toDate, limit = 50 } = req.query;

      let query = `
        SELECT a.*, c.title as course_title, c.course_code
        FROM attendance_records a
        JOIN courses c ON a.course_id = c.id
        WHERE a.student_id = $1
      `;
      const params = [id];
      let paramIndex = 2;

      if (course) {
        query += ` AND c.id = $${paramIndex++}`;
        params.push(course);
      }

      if (fromDate) {
        query += ` AND a.attendance_date >= $${paramIndex++}`;
        params.push(fromDate);
      }

      if (toDate) {
        query += ` AND a.attendance_date <= $${paramIndex++}`;
        params.push(toDate);
      }

      query += ` ORDER BY a.attendance_date DESC LIMIT $${paramIndex}`;
      params.push(parseInt(limit));

      const result = await db.query(query, params);

      res.json({
        success: true,
        data: result.rows.map(row => ({
          ...row,
          external_ids: row.external_ids,
          metadata: row.metadata,
          engagement_indicators: row.engagement_indicators
        })),
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const logger = require('../utils/logger');
      logger.logError(error, { operation: 'getStudentAttendance', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENT_ATTENDANCE_FETCH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// Get student statistics
router.get('/:id/statistics',
  [
    param('id').isUUID().withMessage('Student ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const db = require('../database/connection');

      // Get grades statistics
      const gradesQuery = `
        SELECT
          COUNT(*) as total_grades,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.9 THEN 1 END) as excellent_grades,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.8 THEN 1 END) as good_grades,
          COUNT(CASE WHEN g.score >= gi.max_score * 0.7 THEN 1 END) as satisfactory_grades,
          COUNT(CASE WHEN g.score < gi.max_score * 0.7 THEN 1 END) as needs_improvement_grades,
          AVG(g.score / gi.max_score * 100) as average_percentage,
          MIN(g.score / gi.max_score * 100) as lowest_percentage,
          MAX(g.score / gi.max_score * 100) as highest_percentage
        FROM grades g
        JOIN grade_items gi ON g.grade_item_id = gi.id
        WHERE g.student_id = $1
      `;

      // Get attendance statistics
      const attendanceQuery = `
        SELECT
          COUNT(*) as total_sessions,
          COUNT(CASE WHEN a.status = 'present' THEN 1 END) as present_sessions,
          COUNT(CASE WHEN a.status = 'absent' THEN 1 END) as absent_sessions,
          COUNT(CASE WHEN a.status = 'late' THEN 1 END) as late_sessions,
          COUNT(CASE WHEN a.status = 'excused' THEN 1 END) as excused_sessions,
          ROUND(COUNT(CASE WHEN a.status = 'present' THEN 1 END) * 100.0 / COUNT(*), 2) as attendance_rate
        FROM attendance_records a
        WHERE a.student_id = $1
      `;

      // Get course participation
      const coursesQuery = `
        SELECT
          COUNT(DISTINCT c.id) as total_courses,
          COUNT(DISTINCT g.course_id) as courses_with_grades,
          COUNT(DISTINCT a.course_id) as courses_with_attendance
        FROM students s
        LEFT JOIN grades g ON s.id = g.student_id
        LEFT JOIN attendance_records a ON s.id = a.student_id
        LEFT JOIN courses c ON (g.course_id = c.id OR a.course_id = c.id)
        WHERE s.id = $1
      `;

      const [gradesResult, attendanceResult, coursesResult] = await Promise.all([
        db.query(gradesQuery, [id]),
        db.query(attendanceQuery, [id]),
        db.query(coursesQuery, [id])
      ]);

      const statistics = {
        grades: {
          totalGrades: parseInt(gradesResult.rows[0].total_grades),
          excellentGrades: parseInt(gradesResult.rows[0].excellent_grades),
          goodGrades: parseInt(gradesResult.rows[0].good_grades),
          satisfactoryGrades: parseInt(gradesResult.rows[0].satisfactory_grades),
          needsImprovementGrades: parseInt(gradesResult.rows[0].needs_improvement_grades),
          averagePercentage: gradesResult.rows[0].average_percentage ? parseFloat(gradesResult.rows[0].average_percentage) : null,
          lowestPercentage: gradesResult.rows[0].lowest_percentage ? parseFloat(gradesResult.rows[0].lowest_percentage) : null,
          highestPercentage: gradesResult.rows[0].highest_percentage ? parseFloat(gradesResult.rows[0].highest_percentage) : null
        },
        attendance: {
          totalSessions: parseInt(attendanceResult.rows[0].total_sessions),
          presentSessions: parseInt(attendanceResult.rows[0].present_sessions),
          absentSessions: parseInt(attendanceResult.rows[0].absent_sessions),
          lateSessions: parseInt(attendanceResult.rows[0].late_sessions),
          excusedSessions: parseInt(attendanceResult.rows[0].excused_sessions),
          attendanceRate: parseFloat(attendanceResult.rows[0].attendance_rate) || 0
        },
        courses: {
          totalCourses: parseInt(coursesResult.rows[0].total_courses),
          coursesWithGrades: parseInt(coursesResult.rows[0].courses_with_grades),
          coursesWithAttendance: parseInt(coursesResult.rows[0].courses_with_attendance)
        }
      };

      res.json({
        success: true,
        data: statistics,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const logger = require('../utils/logger');
      logger.logError(error, { operation: 'getStudentStatistics', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENT_STATISTICS_FETCH_FAILED',
          message: error.message
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;