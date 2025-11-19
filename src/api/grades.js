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

// GET /api/grades - Returns paginated list of grades with filtering
router.get('/',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('student').optional().isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course ID must be a valid UUID'),
    query('gradeItem').optional().isUUID().withMessage('Grade item ID must be a valid UUID'),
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
        gradeItem,
        dateFrom,
        dateTo
      } = req.query;

      const offset = (page - 1) * limit;

      let whereClause = 'WHERE 1=1';
      const params = [];
      let paramIndex = 1;

      if (student) {
        whereClause += ` AND g.student_id = $${paramIndex}`;
        params.push(student);
        paramIndex++;
      }

      if (course) {
        whereClause += ` AND ce.course_id = $${paramIndex}`;
        params.push(course);
        paramIndex++;
      }

      if (gradeItem) {
        whereClause += ` AND g.grade_item_id = $${paramIndex}`;
        params.push(gradeItem);
        paramIndex++;
      }

      if (dateFrom) {
        whereClause += ` AND g.graded_at >= $${paramIndex}`;
        params.push(dateFrom);
        paramIndex++;
      }

      if (dateTo) {
        whereClause += ` AND g.graded_at <= $${paramIndex}`;
        params.push(dateTo);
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

      // Get grades with student, course, and grade item details
      const gradesQuery = `
        SELECT
          g.id,
          g.student_id,
          g.grade_item_id,
          g.score,
          g.max_score,
          g.graded_at,
          g.feedback,
          g.rubric_scores,
          g.external_ids,
          g.metadata,
          s.first_name,
          s.last_name,
          s.student_id as student_number,
          s.email as student_email,
          c.course_code,
          c.title as course_title,
          gi.name as grade_item_name,
          gi.category as grade_item_category
        FROM grades g
        JOIN students s ON g.student_id = s.id
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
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
      logger.logError(error, { operation: 'getGrades', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADES_FETCH_FAILED',
          message: 'Failed to fetch grades'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/grades/:id - Returns detailed grade information
router.get('/:id',
  [
    param('id').isUUID().withMessage('Grade ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const gradeQuery = `
        SELECT
          g.id,
          g.student_id,
          g.grade_item_id,
          g.score,
          g.max_score,
          g.graded_at,
          g.feedback,
          g.rubric_scores,
          g.external_ids,
          g.metadata,
          g.created_at,
          g.updated_at,
          s.first_name,
          s.last_name,
          s.student_id as student_number,
          s.email as student_email,
          c.course_code,
          c.title as course_title,
          c.id as course_id,
          gi.name as grade_item_name,
          gi.category as grade_item_category,
          gi.description as grade_item_description,
          gi.due_date as grade_item_due_date
        FROM grades g
        JOIN students s ON g.student_id = s.id
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        LEFT JOIN grade_items gi ON g.grade_item_id = gi.id
        WHERE g.id = $1
      `;

      const gradeResult = await db.query(gradeQuery, [id]);

      if (gradeResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'GRADE_NOT_FOUND',
            message: 'Grade not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const grade = gradeResult.rows[0];

      res.json({
        success: true,
        data: grade,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getGradeById', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADE_FETCH_FAILED',
          message: 'Failed to fetch grade details'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// POST /api/grades - Creates new grade record
router.post('/',
  [
    body('student_id').isUUID().withMessage('Student ID must be a valid UUID'),
    body('grade_item_id').optional().isUUID().withMessage('Grade item ID must be a valid UUID'),
    body('score').isFloat({ min: 0 }).withMessage('Score must be a non-negative number'),
    body('max_score').isFloat({ min: 0 }).withMessage('Max score must be a non-negative number'),
    body('graded_at').optional().isISO8601().withMessage('Graded at must be a valid ISO 8601 date'),
    body('feedback').optional().isString().isLength({ max: 1000 }).withMessage('Feedback must be at most 1000 characters'),
    body('rubric_scores').optional().isObject().withMessage('Rubric scores must be an object'),
    body('external_ids').optional().isObject().withMessage('External IDs must be an object')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        student_id,
        grade_item_id,
        score,
        max_score,
        graded_at = new Date().toISOString(),
        feedback,
        rubric_scores,
        external_ids
      } = req.body;

      // Validate that score is not greater than max_score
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

      // Verify grade item exists if provided
      if (grade_item_id) {
        const gradeItemCheck = await db.query('SELECT id FROM grade_items WHERE id = $1', [grade_item_id]);
        if (gradeItemCheck.rows.length === 0) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Grade item not found'
            },
            timestamp: new Date().toISOString()
          });
        }
      }

      const insertQuery = `
        INSERT INTO grades (
          student_id, grade_item_id, score, max_score, graded_at,
          feedback, rubric_scores, external_ids, metadata
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `;

      const insertParams = [
        student_id,
        grade_item_id || null,
        parseFloat(score),
        parseFloat(max_score),
        graded_at,
        feedback || null,
        JSON.stringify(rubric_scores || {}),
        JSON.stringify(external_ids || {}),
        JSON.stringify({})
      ];

      const insertResult = await db.query(insertQuery, insertParams);
      const newGrade = insertResult.rows[0];

      logger.info('Grade created successfully', {
        gradeId: newGrade.id,
        student_id,
        score: `${score}/${max_score}`
      });

      res.status(201).json({
        success: true,
        data: newGrade,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'createGrade', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADE_CREATE_FAILED',
          message: 'Failed to create grade'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// PUT /api/grades/:id - Updates existing grade
router.put('/:id',
  [
    param('id').isUUID().withMessage('Grade ID must be a valid UUID'),
    body('score').optional().isFloat({ min: 0 }).withMessage('Score must be a non-negative number'),
    body('max_score').optional().isFloat({ min: 0 }).withMessage('Max score must be a non-negative number'),
    body('graded_at').optional().isISO8601().withMessage('Graded at must be a valid ISO 8601 date'),
    body('feedback').optional().isString().isLength({ max: 1000 }).withMessage('Feedback must be at most 1000 characters')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        score,
        max_score,
        graded_at,
        feedback
      } = req.body;

      // Check if grade exists
      const gradeCheck = await db.query('SELECT * FROM grades WHERE id = $1', [id]);
      if (gradeCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'GRADE_NOT_FOUND',
            message: 'Grade not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Build dynamic update query
      const updateFields = [];
      const updateParams = [id];
      let paramIndex = 2;

      if (score !== undefined) {
        updateFields.push(`score = $${paramIndex}`);
        updateParams.push(parseFloat(score));
        paramIndex++;
      }

      if (max_score !== undefined) {
        updateFields.push(`max_score = $${paramIndex}`);
        updateParams.push(parseFloat(max_score));
        paramIndex++;
      }

      // Validate score/max_score relationship if both are provided
      const existingGrade = gradeCheck.rows[0];
      const currentScore = score !== undefined ? parseFloat(score) : existingGrade.score;
      const currentMaxScore = max_score !== undefined ? parseFloat(max_score) : existingGrade.max_score;

      if (currentScore > currentMaxScore) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Score cannot be greater than max score'
          },
          timestamp: new Date().toISOString()
        });
      }

      if (graded_at !== undefined) {
        updateFields.push(`graded_at = $${paramIndex}`);
        updateParams.push(graded_at);
        paramIndex++;
      }

      if (feedback !== undefined) {
        updateFields.push(`feedback = $${paramIndex}`);
        updateParams.push(feedback);
        paramIndex++;
      }

      updateFields.push(`updated_at = $${paramIndex}`);
      updateParams.push(new Date().toISOString());

      if (updateFields.length === 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'No valid fields to update'
          },
          timestamp: new Date().toISOString()
        });
      }

      const updateQuery = `
        UPDATE grades
        SET ${updateFields.join(', ')}
        WHERE id = $1
        RETURNING *
      `;

      const updateResult = await db.query(updateQuery, updateParams);
      const updatedGrade = updateResult.rows[0];

      logger.info('Grade updated successfully', {
        gradeId: id,
        updatedFields: Object.keys(req.body)
      });

      res.json({
        success: true,
        data: updatedGrade,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'updateGrade', params: req.params, body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADE_UPDATE_FAILED',
          message: 'Failed to update grade'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// DELETE /api/grades/:id - Deletes grade record
router.delete('/:id',
  [
    param('id').isUUID().withMessage('Grade ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      // Check if grade exists
      const gradeCheck = await db.query('SELECT id FROM grades WHERE id = $1', [id]);
      if (gradeCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'GRADE_NOT_FOUND',
            message: 'Grade not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const deleteQuery = 'DELETE FROM grades WHERE id = $1 RETURNING id';
      const deleteResult = await db.query(deleteQuery, [id]);

      logger.info('Grade deleted successfully', { gradeId: id });

      res.json({
        success: true,
        data: {
          message: 'Grade deleted successfully',
          deletedId: id
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'deleteGrade', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'GRADE_DELETE_FAILED',
          message: 'Failed to delete grade'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;