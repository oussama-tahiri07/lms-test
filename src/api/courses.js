const express = require('express');
const router = express.Router();
const { query, param } = require('express-validator');
const logger = require('../utils/logger');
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

// GET /api/courses - Returns paginated list of courses with metadata
router.get('/',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('search').optional().isString().trim().isLength({ min: 1, max: 100 }).withMessage('Search term must be 1-100 characters'),
    query('active').optional().isBoolean().withMessage('Active must be a boolean'),
    query('instructor').optional().isUUID().withMessage('Instructor ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        page = 1,
        limit = 20,
        search,
        active,
        instructor
      } = req.query;

      const offset = (page - 1) * limit;

      let whereClause = 'WHERE 1=1';
      const params = [];
      let paramIndex = 1;

      if (search) {
        whereClause += ` AND (c.title ILIKE $${paramIndex} OR c.course_code ILIKE $${paramIndex} OR c.description ILIKE $${paramIndex})`;
        params.push(`%${search}%`);
        paramIndex++;
      }

      if (active !== undefined) {
        whereClause += ` AND c.active = $${paramIndex}`;
        params.push(active === 'true');
        paramIndex++;
      }

      if (instructor) {
        whereClause += ` AND c.instructor_id = $${paramIndex}`;
        params.push(instructor);
        paramIndex++;
      }

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total
        FROM courses c
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].total);

      // Get courses with instructor names
      const coursesQuery = `
        SELECT
          c.id,
          c.course_code,
          c.title,
          c.description,
          c.active,
          c.instructor_id,
          i.first_name || ' ' || i.last_name as instructor_name,
          c.metadata,
          c.created_at,
          c.updated_at,
          (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = c.id AND ce.active = true) as student_count
        FROM courses c
        LEFT JOIN instructors i ON c.instructor_id = i.id
        ${whereClause}
        ORDER BY c.title
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;
      params.push(limit, offset);

      const coursesResult = await db.query(coursesQuery, params);
      const courses = coursesResult.rows;

      const pagination = {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1
      };

      res.json({
        success: true,
        data: courses,
        pagination,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourses', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'COURSES_FETCH_FAILED',
          message: 'Failed to fetch courses'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/courses/:id - Returns detailed course information
router.get('/:id',
  [
    param('id').isUUID().withMessage('Course ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const courseQuery = `
        SELECT
          c.id,
          c.course_code,
          c.title,
          c.description,
          c.active,
          c.instructor_id,
          i.first_name || ' ' || i.last_name as instructor_name,
          c.metadata,
          c.created_at,
          c.updated_at,
          (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = c.id AND ce.active = true) as student_count,
          (SELECT COALESCE(AVG(g.score), 0) FROM grades g
           JOIN course_enrollments ce ON g.student_id = ce.student_id
           WHERE ce.course_id = c.id) as average_grade
        FROM courses c
        LEFT JOIN instructors i ON c.instructor_id = i.id
        WHERE c.id = $1
      `;

      const courseResult = await db.query(courseQuery, [id]);

      if (courseResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'COURSE_NOT_FOUND',
            message: 'Course not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const course = courseResult.rows[0];

      res.json({
        success: true,
        data: course,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourseById', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'COURSE_FETCH_FAILED',
          message: 'Failed to fetch course details'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/courses/:id/students - Returns paginated list of enrolled students
router.get('/:id/students',
  [
    param('id').isUUID().withMessage('Course ID must be a valid UUID'),
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('active').optional().isBoolean().withMessage('Active must be a boolean')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        page = 1,
        limit = 20,
        active = true
      } = req.query;

      // Verify course exists
      const courseCheck = await db.query('SELECT id FROM courses WHERE id = $1', [id]);
      if (courseCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'COURSE_NOT_FOUND',
            message: 'Course not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const offset = (page - 1) * limit;
      const paramIndex = 2;

      let whereClause = 'WHERE ce.course_id = $1';
      const params = [id];

      if (active !== undefined) {
        whereClause += ` AND ce.active = $${paramIndex}`;
        params.push(active === 'true');
      }

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total
        FROM course_enrollments ce
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].total);

      // Get students
      const studentsQuery = `
        SELECT
          s.id,
          s.student_id,
          s.first_name,
          s.last_name,
          s.email,
          ce.enrollment_date,
          ce.active,
          ce.metadata
        FROM course_enrollments ce
        JOIN students s ON ce.student_id = s.id
        ${whereClause}
        ORDER BY s.last_name, s.first_name
        LIMIT $${paramIndex + 1} OFFSET $${paramIndex + 2}
      `;
      params.push(limit, offset);

      const studentsResult = await db.query(studentsQuery, params);
      const students = studentsResult.rows;

      const pagination = {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1
      };

      res.json({
        success: true,
        data: students,
        pagination,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourseStudents', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENTS_FETCH_FAILED',
          message: 'Failed to fetch course students'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/courses/:id/grades - Returns paginated list of grades for the course
router.get('/:id/grades',
  [
    param('id').isUUID().withMessage('Course ID must be a valid UUID'),
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('student').optional().isUUID().withMessage('Student ID must be a valid UUID'),
    query('gradeItem').optional().isUUID().withMessage('Grade item ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        page = 1,
        limit = 20,
        student,
gradeItem
      } = req.query;

      // Verify course exists
      const courseCheck = await db.query('SELECT id FROM courses WHERE id = $1', [id]);
      if (courseCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'COURSE_NOT_FOUND',
            message: 'Course not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const offset = (page - 1) * limit;

      let whereClause = 'WHERE ce.course_id = $1';
      const params = [id];
      let paramIndex = 2;

      if (student) {
        whereClause += ` AND g.student_id = $${paramIndex}`;
        params.push(student);
        paramIndex++;
      }

      if (gradeItem) {
        whereClause += ` AND g.grade_item_id = $${paramIndex}`;
        params.push(gradeItem);
        paramIndex++;
      }

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total
        FROM grades g
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].total);

      // Get grades with student and grade item info
      const gradesQuery = `
        SELECT
          g.id,
          g.score,
          g.max_score,
          g.graded_at,
          g.feedback,
          g.rubric_scores,
          s.first_name,
          s.last_name,
          s.student_id,
          gi.name as grade_item_name,
          gi.category as grade_item_category
        FROM grades g
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        JOIN students s ON g.student_id = s.id
        LEFT JOIN grade_items gi ON g.grade_item_id = gi.id
        ${whereClause}
        ORDER BY g.graded_at DESC
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;
      params.push(limit, offset);

      const gradesResult = await db.query(gradesQuery, params);
      const grades = gradesResult.rows;

      const pagination = {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1
      };

      res.json({
        success: true,
        data: grades,
        pagination,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourseGrades', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADES_FETCH_FAILED',
          message: 'Failed to fetch course grades'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;