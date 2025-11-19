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

// GET /api/attendance - Returns paginated list of attendance records with filtering
router.get('/',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer'),
    query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limit must be between 1 and 100'),
    query('student').optional().isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course ID must be a valid UUID'),
    query('status').optional().isIn(['present', 'absent', 'late', 'excused']).withMessage('Status must be one of: present, absent, late, excused'),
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
        status,
        dateFrom,
        dateTo
      } = req.query;

      const offset = (page - 1) * limit;

      let whereClause = 'WHERE 1=1';
      const params = [];
      let paramIndex = 1;

      if (student) {
        whereClause += ` AND a.student_id = $${paramIndex}`;
        params.push(student);
        paramIndex++;
      }

      if (course) {
        whereClause += ` AND ce.course_id = $${paramIndex}`;
        params.push(course);
        paramIndex++;
      }

      if (status) {
        whereClause += ` AND a.status = $${paramIndex}`;
        params.push(status);
        paramIndex++;
      }

      if (dateFrom) {
        whereClause += ` AND a.attendance_date >= $${paramIndex}`;
        params.push(dateFrom);
        paramIndex++;
      }

      if (dateTo) {
        whereClause += ` AND a.attendance_date <= $${paramIndex}`;
        params.push(dateTo);
        paramIndex++;
      }

      // Get total count
      const countQuery = `
        SELECT COUNT(*) as total
        FROM attendance_records a
        JOIN students s ON a.student_id = s.id
        JOIN course_enrollments ce ON a.student_id = ce.student_id
        ${whereClause}
      `;
      const countResult = await db.query(countQuery, params);
      const total = parseInt(countResult.rows[0].total);

      // Get attendance records with student and course details
      const attendanceQuery = `
        SELECT
          a.id,
          a.student_id,
          a.course_id,
          a.attendance_date,
          a.status,
          a.duration,
          a.notes,
          a.engagement_indicators,
          a.external_ids,
          a.metadata,
          a.created_at,
          a.updated_at,
          s.first_name,
          s.last_name,
          s.student_id as student_number,
          s.email as student_email,
          c.course_code,
          c.title as course_title
        FROM attendance_records a
        JOIN students s ON a.student_id = s.id
        JOIN course_enrollments ce ON a.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        ${whereClause}
        ORDER BY a.attendance_date DESC, s.last_name, s.first_name
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;
      params.push(limit, offset);

      const attendanceResult = await db.query(attendanceQuery, params);
      const attendanceRecords = attendanceResult.rows;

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
        data: attendanceRecords,
        pagination,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getAttendance', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_FETCH_FAILED',
          message: 'Failed to fetch attendance records'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/attendance/:id - Returns detailed attendance record
router.get('/:id',
  [
    param('id').isUUID().withMessage('Attendance ID must be a valid UUID')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;

      const attendanceQuery = `
        SELECT
          a.id,
          a.student_id,
          a.course_id,
          a.attendance_date,
          a.status,
          a.duration,
          a.notes,
          a.engagement_indicators,
          a.external_ids,
          a.metadata,
          a.created_at,
          a.updated_at,
          s.first_name,
          s.last_name,
          s.student_id as student_number,
          s.email as student_email,
          c.course_code,
          c.title as course_title,
          c.id as course_id
        FROM attendance_records a
        JOIN students s ON a.student_id = s.id
        JOIN course_enrollments ce ON a.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        WHERE a.id = $1
      `;

      const attendanceResult = await db.query(attendanceQuery, [id]);

      if (attendanceResult.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'ATTENDANCE_NOT_FOUND',
            message: 'Attendance record not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      const attendanceRecord = attendanceResult.rows[0];

      res.json({
        success: true,
        data: attendanceRecord,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getAttendanceById', params: req.params });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_FETCH_FAILED',
          message: 'Failed to fetch attendance record'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// POST /api/attendance - Creates new attendance record
router.post('/',
  [
    body('student_id').isUUID().withMessage('Student ID must be a valid UUID'),
    body('course_id').isUUID().withMessage('Course ID must be a valid UUID'),
    body('attendance_date').isISO8601().withMessage('Attendance date must be a valid ISO 8601 date'),
    body('status').isIn(['present', 'absent', 'late', 'excused']).withMessage('Status must be one of: present, absent, late, excused'),
    body('duration').optional().isInt({ min: 0 }).withMessage('Duration must be a non-negative integer'),
    body('notes').optional().isString().isLength({ max: 500 }).withMessage('Notes must be at most 500 characters'),
    body('engagement_indicators').optional().isObject().withMessage('Engagement indicators must be an object'),
    body('external_ids').optional().isObject().withMessage('External IDs must be an object')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const {
        student_id,
        course_id,
        attendance_date,
        status,
        duration,
        notes,
        engagement_indicators,
        external_ids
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

      // Verify course exists
      const courseCheck = await db.query('SELECT id FROM courses WHERE id = $1', [course_id]);
      if (courseCheck.rows.length === 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Course not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Verify student is enrolled in course
      const enrollmentCheck = await db.query(
        'SELECT id FROM course_enrollments WHERE student_id = $1 AND course_id = $2 AND active = true',
        [student_id, course_id]
      );

      if (enrollmentCheck.rows.length === 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Student is not enrolled in this course'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Check if attendance record already exists for this student, course, and date
      const existingRecord = await db.query(
        'SELECT id FROM attendance_records WHERE student_id = $1 AND course_id = $2 AND attendance_date = $3',
        [student_id, course_id, attendance_date]
      );

      if (existingRecord.rows.length > 0) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Attendance record already exists for this student, course, and date'
          },
          timestamp: new Date().toISOString()
        });
      }

      const insertQuery = `
        INSERT INTO attendance_records (
          student_id, course_id, attendance_date, status, duration,
          notes, engagement_indicators, external_ids, metadata
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
      `;

      const insertParams = [
        student_id,
        course_id,
        attendance_date,
        status,
        duration || null,
        notes || null,
        JSON.stringify(engagement_indicators || {}),
        JSON.stringify(external_ids || {}),
        JSON.stringify({})
      ];

      const insertResult = await db.query(insertQuery, insertParams);
      const newAttendance = insertResult.rows[0];

      logger.info('Attendance record created successfully', {
        attendanceId: newAttendance.id,
        student_id,
        course_id,
        attendance_date,
        status
      });

      res.status(201).json({
        success: true,
        data: newAttendance,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'createAttendance', body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_CREATE_FAILED',
          message: 'Failed to create attendance record'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// PUT /api/attendance/:id - Updates attendance record
router.put('/:id',
  [
    param('id').isUUID().withMessage('Attendance ID must be a valid UUID'),
    body('status').optional().isIn(['present', 'absent', 'late', 'excused']).withMessage('Status must be one of: present, absent, late, excused'),
    body('duration').optional().isInt({ min: 0 }).withMessage('Duration must be a non-negative integer'),
    body('notes').optional().isString().isLength({ max: 500 }).withMessage('Notes must be at most 500 characters'),
    body('engagement_indicators').optional().isObject().withMessage('Engagement indicators must be an object')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { id } = req.params;
      const {
        status,
        duration,
        notes,
        engagement_indicators
      } = req.body;

      // Check if attendance record exists
      const attendanceCheck = await db.query('SELECT * FROM attendance_records WHERE id = $1', [id]);
      if (attendanceCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'ATTENDANCE_NOT_FOUND',
            message: 'Attendance record not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      // Build dynamic update query
      const updateFields = [];
      const updateParams = [id];
      let paramIndex = 2;

      if (status !== undefined) {
        updateFields.push(`status = $${paramIndex}`);
        updateParams.push(status);
        paramIndex++;
      }

      if (duration !== undefined) {
        updateFields.push(`duration = $${paramIndex}`);
        updateParams.push(duration);
        paramIndex++;
      }

      if (notes !== undefined) {
        updateFields.push(`notes = $${paramIndex}`);
        updateParams.push(notes);
        paramIndex++;
      }

      if (engagement_indicators !== undefined) {
        updateFields.push(`engagement_indicators = $${paramIndex}`);
        updateParams.push(JSON.stringify(engagement_indicators));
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
        UPDATE attendance_records
        SET ${updateFields.join(', ')}
        WHERE id = $1
        RETURNING *
      `;

      const updateResult = await db.query(updateQuery, updateParams);
      const updatedAttendance = updateResult.rows[0];

      logger.info('Attendance record updated successfully', {
        attendanceId: id,
        updatedFields: Object.keys(req.body)
      });

      res.json({
        success: true,
        data: updatedAttendance,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'updateAttendance', params: req.params, body: req.body });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_UPDATE_FAILED',
          message: 'Failed to update attendance record'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/attendance/course/:courseId/summary - Returns attendance summary for course
router.get('/course/:courseId/summary',
  [
    param('courseId').isUUID().withMessage('Course ID must be a valid UUID'),
    query('dateFrom').optional().isISO8601().withMessage('Date from must be a valid ISO 8601 date'),
    query('dateTo').optional().isISO8601().withMessage('Date to must be a valid ISO 8601 date')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const { dateFrom, dateTo } = req.query;

      // Verify course exists
      const courseCheck = await db.query('SELECT id FROM courses WHERE id = $1', [courseId]);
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

      let dateFilter = '';
      const params = [courseId];
      let paramIndex = 2;

      if (dateFrom) {
        dateFilter += ` AND attendance_date >= $${paramIndex}`;
        params.push(dateFrom);
        paramIndex++;
      }

      if (dateTo) {
        dateFilter += ` AND attendance_date <= $${paramIndex}`;
        params.push(dateTo);
        paramIndex++;
      }

      const summaryQuery = `
        SELECT
          COUNT(*) as total_sessions,
          COUNT(CASE WHEN status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN status = 'absent' THEN 1 END) as absent_count,
          COUNT(CASE WHEN status = 'late' THEN 1 END) as late_count,
          COUNT(CASE WHEN status = 'excused' THEN 1 END) as excused_count,
          ROUND(
            (COUNT(CASE WHEN status IN ('present', 'late') THEN 1 END) * 100.0 / NULLIF(COUNT(*), 0)), 2
          ) as attendance_rate,
          COUNT(DISTINCT student_id) as unique_students
        FROM attendance_records
        WHERE course_id = $1${dateFilter}
      `;

      const summaryResult = await db.query(summaryQuery, params);
      const summary = summaryResult.rows[0];

      res.json({
        success: true,
        data: {
          courseId,
          dateRange: {
            from: dateFrom || null,
            to: dateTo || null
          },
          totalSessions: parseInt(summary.total_sessions),
          presentCount: parseInt(summary.present_count),
          absentCount: parseInt(summary.absent_count),
          lateCount: parseInt(summary.late_count),
          excusedCount: parseInt(summary.excused_count),
          attendanceRate: parseFloat(summary.attendance_rate),
          uniqueStudents: parseInt(summary.unique_students)
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourseAttendanceSummary', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_SUMMARY_FAILED',
          message: 'Failed to fetch course attendance summary'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/attendance/student/:studentId/summary - Returns attendance summary for student
router.get('/student/:studentId/summary',
  [
    param('studentId').isUUID().withMessage('Student ID must be a valid UUID'),
    query('course').optional().isUUID().withMessage('Course ID must be a valid UUID'),
    query('dateFrom').optional().isISO8601().withMessage('Date from must be a valid ISO 8601 date'),
    query('dateTo').optional().isISO8601().withMessage('Date to must be a valid ISO 8601 date')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { studentId } = req.params;
      const { course, dateFrom, dateTo } = req.query;

      // Verify student exists
      const studentCheck = await db.query('SELECT id FROM students WHERE id = $1', [studentId]);
      if (studentCheck.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'STUDENT_NOT_FOUND',
            message: 'Student not found'
          },
          timestamp: new Date().toISOString()
        });
      }

      let whereClause = 'WHERE student_id = $1';
      const params = [studentId];
      let paramIndex = 2;

      if (course) {
        whereClause += ` AND course_id = $${paramIndex}`;
        params.push(course);
        paramIndex++;
      }

      if (dateFrom) {
        whereClause += ` AND attendance_date >= $${paramIndex}`;
        params.push(dateFrom);
        paramIndex++;
      }

      if (dateTo) {
        whereClause += ` AND attendance_date <= $${paramIndex}`;
        params.push(dateTo);
        paramIndex++;
      }

      const summaryQuery = `
        SELECT
          COUNT(*) as total_sessions,
          COUNT(CASE WHEN status = 'present' THEN 1 END) as present_count,
          COUNT(CASE WHEN status = 'absent' THEN 1 END) as absent_count,
          COUNT(CASE WHEN status = 'late' THEN 1 END) as late_count,
          COUNT(CASE WHEN status = 'excused' THEN 1 END) as excused_count,
          ROUND(
            (COUNT(CASE WHEN status IN ('present', 'late') THEN 1 END) * 100.0 / NULLIF(COUNT(*), 0)), 2
          ) as attendance_rate,
          COUNT(DISTINCT course_id) as courses_count
        FROM attendance_records
        ${whereClause}
      `;

      const summaryResult = await db.query(summaryQuery, params);
      const summary = summaryResult.rows[0];

      res.json({
        success: true,
        data: {
          studentId,
          filters: {
            courseId: course || null,
            dateFrom: dateFrom || null,
            dateTo: dateTo || null
          },
          totalSessions: parseInt(summary.total_sessions),
          presentCount: parseInt(summary.present_count),
          absentCount: parseInt(summary.absent_count),
          lateCount: parseInt(summary.late_count),
          excusedCount: parseInt(summary.excused_count),
          attendanceRate: parseFloat(summary.attendance_rate),
          coursesCount: parseInt(summary.courses_count)
        },
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getStudentAttendanceSummary', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'ATTENDANCE_SUMMARY_FAILED',
          message: 'Failed to fetch student attendance summary'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;