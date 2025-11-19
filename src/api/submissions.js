const express = require('express');
const router = express.Router();
const { body, query, param } = require('express-validator');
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

// GET /api/submissions - Returns paginated list of submissions with filtering
router.get('/',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('student').optional().isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course ID must be a valid UUID'),
    query('assignment').optional().isUUID().withMessage('Assignment ID must be a valid UUID'),
    query('status').optional().isIn(['draft', 'submitted', 'graded', 'returned']).withMessage('Status must be one of: draft, submitted, graded, returned'),
    query('dateFrom').optional().isISO8601().withMessage('Date from must be a valid ISO 8601 date'),
    query('dateTo').optional().isISO8601().withMessage('Date to must be a valid ISO 8601 date')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        page = 1,
        limit = 20,
        student,
        course,
        assignment,
        status,
        dateFrom,
        dateTo
      } = req.query;

      const offset = (page - 1) * limit;

      let whereClause = 'WHERE 1=1';
      const params = [];
      let paramIndex = 1;

      if (student) {
        whereClause += ` AND s.student_id = $${paramIndex}`;
        params.push(student);
        paramIndex++;
      }

      if (course) {
        whereClause += ` AND ce.course_id = $${paramIndex}`;
        params.push(course);
        paramIndex++;
      }

      if (assignment) {
        whereClause += ` AND s.assignment_id = $${paramIndex}`;
        params.push(assignment);
        paramIndex++;
      }

      if (status) {
        whereClause += ` AND s.status = $${paramIndex}`;
        params.push(status);
        paramIndex++;
      }

      if (dateFrom) {
        whereClause += ` AND s.submitted_at >= $${paramIndex}`;
        params.push(dateFrom);
        paramIndex++;
      }

      if (dateTo) {
        whereClause += ` AND s.submitted_at <= $${paramIndex}`;
        params.push(dateTo);
        paramIndex++;
      }

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total
        FROM submissions s
        JOIN students st ON s.student_id = st.id
        JOIN course_enrollments ce ON s.student_id = ce.student_id
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].total);

      // Get submissions with student and course details
      const submissionsQuery = `
        SELECT
          s.id,
          s.student_id,
          s.assignment_id,
          s.content,
          s.submitted_at,
          s.status,
          s.score,
          s.max_score,
          s.feedback,
          s.graded_by,
          s.graded_at,
          s.metadata,
          s.created_at,
          s.updated_at,
          st.first_name,
          st.last_name,
          st.student_id as student_number,
          st.email as student_email,
          c.course_code,
          c.title as course_title,
          a.title as assignment_title,
          a.description as assignment_description
        FROM submissions s
        JOIN students st ON s.student_id = st.id
        JOIN course_enrollments ce ON s.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        LEFT JOIN assignments a ON s.assignment_id = a.id
        ${whereClause}
        ORDER BY s.submitted_at DESC
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;
      params.push(limit, offset);

      const submissionsResult = await db.query(submissionsQuery, params);
      const submissions = submissionsResult.rows;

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
        data: submissions,
        pagination,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getSubmissions', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'SUBMISSIONS_FETCH_FAILED',
          message: 'Failed to fetch submissions'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/submissions/:id - Returns detailed submission information
router.get('/:id',
  [
    param('id').isUUID().withMessage('Submission ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const submissionQuery = `
        SELECT
          s.id,
          s.student_id,
          s.assignment_id,
          s.content,
s.submitted_at,
          s.status,
          s.score,
          s.max_score,
          s.feedback,
          s.graded_by,
          s.graded_at,
          s.metadata,
          s.created_at,
          s.updated_at,
          st.first_name,
          st.last_name,
          st.student_id as student_number,
          st.email as student_email,
          c.course_code,
          c.title as course_title,
          c.id as course_id,
          a.title as assignment_title,
          a.description as assignment_description,
          a.due_date as assignment_due_date,
          a.points_possible as assignment_points
        FROM submissions s
        JOIN students st ON s.student_id = st.id
        JOIN course_enrollments ce ON s.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        LEFT JOIN assignments a ON s.assignment_id = a.id
        WHERE s.id = $1
      `;

      const submissionResult = await db.query(submissionQuery, [id]);

      if (submissionResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'SUBMISSION_NOT_FOUND',
            message: 'Submission not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const submission = submissionResult.rows[0];

      res.json({
        success: true,
        data: submission,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getSubmissionById', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'SUBMISSION_FETCH_FAILED',
          message: 'Failed to fetch submission details'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// POST /api/submissions - Creates new submission record
router.post('/',
  [
    body('student_id').isUUID().withMessage('Student ID must be a valid UUID'),
    body('assignment_id').isUUID().withMessage('Assignment ID must be a valid UUID'),
    body('content').isString().isLength({ min: 1, max: 10000 }).withMessage('Content must be 1-10000 characters'),
    body('submitted_at').optional().isISO8601().withMessage('Submitted at must be a valid ISO 8601 date'),
    body('status').isIn(['draft', 'submitted']).withMessage('Status must be draft or submitted')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        student_id,
        assignment_id,
        content,
        submitted_at = new Date().toISOString(),
        status
      } = req.body;

      // Verify student exists
      const studentCheck = await db.query('SELECT id FROM students WHERE id = $1', [student_id]);
      if (studentCheck.rows.length === 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Student not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Verify assignment exists if provided
      if (assignment_id) {
        const assignmentCheck = await db.query('SELECT id FROM assignments WHERE id = $1', [assignment_id]);
        if (assignmentCheck.rows.length === 0) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Assignment not found'
            },
            timestamp: new Date().toISOString()
          });
        }
      }

      // Check if submission already exists for this student and assignment
      const existingSubmission = await db.query(
        'SELECT id FROM submissions WHERE student_id = $1 AND assignment_id = $2',
        [student_id, assignment_id]
      );

      if (existingSubmission.rows.length > 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Submission already exists for this student and assignment'
          },
          timestamp: new Date().toISOString()
        });
      }

      const insertQuery = `
        INSERT INTO submissions (
          student_id, assignment_id, content, submitted_at, status, metadata
        ) VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
      `;

      const insertParams = [
        student_id,
        assignment_id,
        content,
        submitted_at,
        status,
        JSON.stringify({})
      ];

      const insertResult = await db.query(insertQuery, insertParams);
      const newSubmission = insertResult.rows[0];

      logger.info('Submission created successfully', {
        submissionId: newSubmission.id,
        student_id,
        assignment_id,
        status
      });

      res.status(201).json({
        success: true,
        data: newSubmission,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'createSubmission', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'SUBMISSION_CREATE_FAILED',
          message: 'Failed to create submission'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// PUT /api/submissions/:id/grade - Grades a submission
router.put('/:id/grade',
  [
    param('id').isUUID().withMessage('Submission ID must be a valid UUID'),
    body('score').isFloat({ min: 0 }).withMessage('Score must be a non-negative number'),
    body('max_score').isFloat({ min: 0 }).withMessage('Max score must be a non-negative number'),
    body('feedback').optional().isString().isLength({ max: 2000 }).withMessage('Feedback must be at most 2000 characters'),
    body('graded_by').optional().isUUID().withMessage('Graded by must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        score,
        max_score,
        feedback,
        graded_by
      } = req.body;

      // Check if submission exists
      const submissionCheck = await db.query('SELECT * FROM submissions WHERE id = $1', [id]);
      if (submissionCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'SUBMISSION_NOT_FOUND',
            message: 'Submission not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Validate score/max_score relationship
      if (score > max_score) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Score cannot be greater than max score'
          },
          timestamp: new Date().toISOString()
        });
      }

      const updateQuery = `
        UPDATE submissions
        SET score = $2, max_score = $3, feedback = $4, graded_by = $5,
            graded_at = $6, status = 'graded', updated_at = $7
        WHERE id = $1
        RETURNING *
      `;

      const updateParams = [
        id,
        parseFloat(score),
        parseFloat(max_score),
        feedback || null,
        graded_by || null,
        new Date().toISOString(),
        new Date().toISOString()
      ];

      const updateResult = await db.query(updateQuery, updateParams);
      const gradedSubmission = updateResult.rows[0];

      logger.info('Submission graded successfully', {
        submissionId: id,
        score: `${score}/${max_score}`,
        graded_by
      });

      res.json({
        success: true,
        data: gradedSubmission,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'gradeSubmission', params: req.params, body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'SUBMISSION_GRADE_FAILED',
          message: 'Failed to grade submission'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// PUT /api/submissions/:id/status - Updates submission status
router.put('/:id/status',
  [
    param('id').isUUID().withMessage('Submission ID must be a valid UUID'),
    body('status').isIn(['draft', 'submitted', 'graded', 'returned']).withMessage('Status must be one of: draft, submitted, graded, returned')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      // Check if submission exists
      const submissionCheck = await db.query('SELECT * FROM submissions WHERE id = $1', [id]);
      if (submissionCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'SUBMISSION_NOT_FOUND',
            message: 'Submission not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const updateQuery = `
        UPDATE submissions
        SET status = $2, updated_at = $3
        WHERE id = $1
        RETURNING *
      `;

      const updateParams = [
        id,
        status,
        new Date().toISOString()
      ];

      const updateResult = await db.query(updateQuery, updateParams);
      const updatedSubmission = updateResult.rows[0];

      logger.info('Submission status updated successfully', {
        submissionId: id,
        newStatus: status
      });

      res.json({
        success: true,
        data: updatedSubmission,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'updateSubmissionStatus', params: req.params, body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'STATUS_UPDATE_FAILED',
          message: 'Failed to update submission status'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;