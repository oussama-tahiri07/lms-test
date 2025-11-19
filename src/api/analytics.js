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

// Helper function to calculate date range based on timeRange
function getDateRange(timeRange) {
  const now = new Date();
  let fromDate;

  switch (timeRange) {
    case '7d':
      fromDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      break;
    case '30d':
      fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      break;
    case '90d':
      fromDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      break;
    case '1y':
      fromDate = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
      break;
    default:
      fromDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000); // Default to 30 days
  }

  return { fromDate: fromDate.toISOString(), toDate: now.toISOString() };
}

// GET /api/analytics/dashboard - Returns dashboard metrics
router.get('/dashboard',
  [
    query('timeRange').optional().isIn(['7d', '30d', '90d', '1y']).withMessage('Time range must be one of: 7d, 30d, 90d, 1y')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { timeRange = '30d' } = req.query;
      const { fromDate, toDate } = getDateRange(timeRange);

      // Get total counts
      const studentsQuery = 'SELECT COUNT(*) as count FROM students WHERE active = true';
      const coursesQuery = 'SELECT COUNT(*) as count FROM courses WHERE active = true';

      // Get recent activity counts
      const recentGradesQuery = `
        SELECT COUNT(*) as count
        FROM grades
        WHERE created_at >= $1 AND created_at <= $2
      `;
      const recentSubmissionsQuery = `
        SELECT COUNT(*) as count
        FROM submissions
        WHERE submitted_at >= $1 AND submitted_at <= $2
      `;
      const recentAttendanceQuery = `
        SELECT COUNT(*) as count
        FROM attendance_records
        WHERE attendance_date >= $1 AND attendance_date <= $2
      `;

      const [
        studentsResult,
        coursesResult,
        gradesResult,
        submissionsResult,
        attendanceResult
      ] = await Promise.all([
        db.query(studentsQuery),
        db.query(coursesQuery),
        db.query(recentGradesQuery, [fromDate, toDate]),
        db.query(recentSubmissionsQuery, [fromDate, toDate]),
        db.query(recentAttendanceQuery, [fromDate, toDate])
      ]);

      const dashboardMetrics = {
        overview: {
          totalStudents: parseInt(studentsResult.rows[0].count),
          totalCourses: parseInt(coursesResult.rows[0].count)
        },
        recentActivity: {
          timeRange,
          period: { from: fromDate, to: toDate },
          gradesRecorded: parseInt(gradesResult.rows[0].count),
          submissionsMade: parseInt(submissionsResult.rows[0].count),
          attendanceRecords: parseInt(attendanceResult.rows[0].count)
        }
      };

      res.json({
        success: true,
        data: dashboardMetrics,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getDashboardMetrics', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'DASHBOARD_METRICS_FETCH_FAILED',
          message: 'Failed to fetch dashboard metrics'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/analytics/performance/course/:courseId - Returns course performance analytics
router.get('/performance/course/:courseId',
  [
    param('courseId').isUUID().withMessage('Course ID must be a valid UUID'),
    query('timeRange').optional().isIn(['7d', '30d', '90d', '1y']).withMessage('Time range must be one of: 7d, 30d, 90d, 1y'),
    query('includeAttendance').optional().isBoolean().withMessage('Include attendance must be a boolean')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const { timeRange = '30d', includeAttendance = false } = req.query;
      const { fromDate, toDate } = getDateRange(timeRange);

      // Verify course exists
      const courseCheck = await db.query('SELECT id, title FROM courses WHERE id = $1', [courseId]);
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

      // Get grade distribution
      const gradeDistributionQuery = `
        SELECT
          CASE
            WHEN g.score / g.max_score >= 0.9 THEN 'A (90-100%)'
            WHEN g.score / g.max_score >= 0.8 THEN 'B (80-89%)'
            WHEN g.score / g.max_score >= 0.7 THEN 'C (70-79%)'
            WHEN g.score / g.max_score >= 0.6 THEN 'D (60-69%)'
            ELSE 'F (0-59%)'
          END as grade_range,
          COUNT(*) as count,
          ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER(), 2) as percentage
        FROM grades g
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        WHERE ce.course_id = $1 AND g.graded_at >= $2 AND g.graded_at <= $3
        GROUP BY grade_range
        ORDER BY
          CASE
            WHEN grade_range = 'A (90-100%)' THEN 1
            WHEN grade_range = 'B (80-89%)' THEN 2
            WHEN grade_range = 'C (70-79%)' THEN 3
            WHEN grade_range = 'D (60-69%)' THEN 4
            ELSE 5
          END
      `;

      // Get grade trends
      const gradeTrendsQuery = `
        SELECT
          DATE_TRUNC('week', g.graded_at) as week,
          ROUND(AVG(g.score / g.max_score * 100), 2) as average_grade,
          COUNT(*) as grade_count
        FROM grades g
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        WHERE ce.course_id = $1 AND g.graded_at >= $2 AND g.graded_at <= $3
        GROUP BY DATE_TRUNC('week', g.graded_at)
        ORDER BY week
      `;

      const [gradeDistributionResult, gradeTrendsResult] = await Promise.all([
        db.query(gradeDistributionQuery, [courseId, fromDate, toDate]),
        db.query(gradeTrendsQuery, [courseId, fromDate, toDate])
      ]);

      const performanceAnalytics = {
        courseId,
        courseTitle: courseCheck.rows[0].title,
        timeRange,
        period: { from: fromDate, to: toDate },
        gradeDistribution: gradeDistributionResult.rows,
        gradeTrends: gradeTrendsResult.rows
      };

      // Include attendance data if requested
      if (includeAttendance === 'true') {
        const attendanceTrendsQuery = `
          SELECT
            DATE_TRUNC('week', ar.attendance_date) as week,
            COUNT(*) as total_records,
            COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) as present_count,
            ROUND(
              (COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) * 100.0 / COUNT(*)), 2
            ) as attendance_rate
          FROM attendance_records ar
          WHERE ar.course_id = $1 AND ar.attendance_date >= $2 AND ar.attendance_date <= $3
          GROUP BY DATE_TRUNC('week', ar.attendance_date)
          ORDER BY week
        `;

        const attendanceResult = await db.query(attendanceTrendsQuery, [courseId, fromDate, toDate]);
        performanceAnalytics.attendanceTrends = attendanceResult.rows;
      }

      res.json({
        success: true,
        data: performanceAnalytics,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCoursePerformanceAnalytics', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'COURSE_ANALYTICS_FAILED',
          message: 'Failed to fetch course performance analytics'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/analytics/performance/student/:studentId - Returns student performance analytics
router.get('/performance/student/:studentId',
  [
    param('studentId').isUUID().withMessage('Student ID must be a valid UUID'),
    query('timeRange').optional().isIn(['7d', '30d', '90d', '1y']).withMessage('Time range must be one of: 7d, 30d, 90d, 1y'),
    query('includeComparisons').optional().isBoolean().withMessage('Include comparisons must be a boolean')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { studentId } = req.params;
      const { timeRange = '30d', includeComparisons = false } = req.query;
      const { fromDate, toDate } = getDateRange(timeRange);

      // Verify student exists
      const studentCheck = await db.query('SELECT id, first_name, last_name FROM students WHERE id = $1', [studentId]);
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

      // Get student grade trends
      const gradeTrendsQuery = `
        SELECT
          DATE_TRUNC('week', g.graded_at) as week,
          ROUND(AVG(g.score / g.max_score * 100), 2) as average_grade,
          COUNT(*) as grade_count,
          c.title as course_title
        FROM grades g
        JOIN course_enrollments ce ON g.student_id = ce.student_id
        JOIN courses c ON ce.course_id = c.id
        WHERE g.student_id = $1 AND g.graded_at >= $2 AND g.graded_at <= $3
        GROUP BY DATE_TRUNC('week', g.graded_at), c.title
        ORDER BY week
      `;

      // Get attendance patterns
      const attendancePatternsQuery = `
        SELECT
          ar.status,
          COUNT(*) as count,
          ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER(), 2) as percentage
        FROM attendance_records ar
        WHERE ar.student_id = $1 AND ar.attendance_date >= $2 AND ar.attendance_date <= $3
        GROUP BY ar.status
        ORDER BY count DESC
      `;

      const [gradeTrendsResult, attendancePatternsResult] = await Promise.all([
        db.query(gradeTrendsQuery, [studentId, fromDate, toDate]),
        db.query(attendancePatternsQuery, [studentId, fromDate, toDate])
      ]);

      const studentAnalytics = {
        studentId,
        studentName: `${studentCheck.rows[0].first_name} ${studentCheck.rows[0].last_name}`,
        timeRange,
        period: { from: fromDate, to: toDate },
        gradeTrends: gradeTrendsResult.rows,
        attendancePatterns: attendancePatternsResult.rows
      };

      // Include comparisons if requested
      if (includeComparisons === 'true') {
        // Get class averages for comparison
        const classComparisonQuery = `
          SELECT
            c.title as course_title,
            ROUND(AVG(g.score / g.max_score * 100), 2) as class_average,
            ROUND(AVG(CASE WHEN g.student_id = $1 THEN g.score / g.max_score * 100 END), 2) as student_average
          FROM grades g
          JOIN course_enrollments ce ON g.student_id = ce.student_id
          JOIN courses c ON ce.course_id = c.id
          WHERE g.graded_at >= $2 AND g.graded_at <= $3
          GROUP BY c.title
          HAVING AVG(CASE WHEN g.student_id = $1 THEN g.score / g.max_score * 100 END) IS NOT NULL
        `;

        const comparisonResult = await db.query(classComparisonQuery, [studentId, fromDate, toDate]);
        studentAnalytics.classComparisons = comparisonResult.rows;
      }

      res.json({
        success: true,
        data: studentAnalytics,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getStudentPerformanceAnalytics', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'STUDENT_ANALYTICS_FAILED',
          message: 'Failed to fetch student performance analytics'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/analytics/engagement/course/:courseId - Returns course engagement metrics
router.get('/engagement/course/:courseId',
  [
    param('courseId').isUUID().withMessage('Course ID must be a valid UUID'),
    query('timeRange').optional().isIn(['7d', '30d', '90d', '1y']).withMessage('Time range must be one of: 7d, 30d, 90d, 1y'),
    query('granularity').optional().isIn(['daily', 'weekly', 'monthly']).withMessage('Granularity must be one of: daily, weekly, monthly')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { courseId } = req.params;
      const { timeRange = '30d', granularity = 'weekly' } = req.query;
      const { fromDate, toDate } = getDateRange(timeRange);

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

      // Determine date trunc function based on granularity
      const dateTrunc = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';

      // Get submission rates
      const submissionRatesQuery = `
        SELECT
          DATE_TRUNC('${dateTrunc}', s.submitted_at) as period,
          COUNT(*) as submissions_count,
          COUNT(DISTINCT s.student_id) as unique_students,
          (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = $1 AND ce.active = true) as total_enrolled
        FROM submissions s
        JOIN course_enrollments ce ON s.student_id = ce.student_id
        WHERE ce.course_id = $1 AND s.submitted_at >= $2 AND s.submitted_at <= $3
        GROUP BY DATE_TRUNC('${dateTrunc}', s.submitted_at)
        ORDER BY period
      `;

      // Get participation trends
      const participationTrendsQuery = `
        SELECT
          DATE_TRUNC('${dateTrunc}', COALESCE(ar.attendance_date, g.graded_at, s.submitted_at)) as period,
          COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) as attendance_count,
          COUNT(g.id) as grades_count,
          COUNT(s.id) as submissions_count
        FROM course_enrollments ce
        LEFT JOIN attendance_records ar ON ce.student_id = ar.student_id AND ar.course_id = ce.course_id
          AND ar.attendance_date >= $2 AND ar.attendance_date <= $3
        LEFT JOIN grades g ON ce.student_id = g.student_id
          AND g.graded_at >= $2 AND g.graded_at <= $3
        LEFT JOIN submissions s ON ce.student_id = s.student_id
          AND s.submitted_at >= $2 AND s.submitted_at <= $3
        WHERE ce.course_id = $1
        GROUP BY DATE_TRUNC('${dateTrunc}', COALESCE(ar.attendance_date, g.graded_at, s.submitted_at))
        ORDER BY period
      `;

      const [submissionRatesResult, participationTrendsResult] = await Promise.all([
        db.query(submissionRatesQuery, [courseId, fromDate, toDate]),
        db.query(participationTrendsQuery, [courseId, fromDate, toDate])
      ]);

      const engagementAnalytics = {
        courseId,
        timeRange,
        granularity,
        period: { from: fromDate, to: toDate },
        submissionRates: submissionRatesResult.rows.map(row => ({
          ...row,
          submissionRate: row.total_enrolled > 0 ? Math.round((row.unique_students / row.total_enrolled) * 100) : 0
        })),
        participationTrends: participationTrendsResult.rows
      };

      res.json({
        success: true,
        data: engagementAnalytics,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getCourseEngagementAnalytics', params: req.params, query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'ENGAGEMENT_ANALYTICS_FAILED',
          message: 'Failed to fetch course engagement analytics'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/analytics/trends - Returns system-wide trends over time
router.get('/trends',
  [
    query('metric').optional().isIn(['enrollment', 'grades', 'attendance']).withMessage('Metric must be one of: enrollment, grades, attendance'),
    query('timeRange').optional().isIn(['7d', '30d', '90d', '1y']).withMessage('Time range must be one of: 7d, 30d, 90d, 1y'),
    query('granularity').optional().isIn(['daily', 'weekly', 'monthly']).withMessage('Granularity must be one of: daily, weekly, monthly')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { metric = 'enrollment', timeRange = '30d', granularity = 'weekly' } = req.query;
      const { fromDate, toDate } = getDateRange(timeRange);

      const dateTrunc = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';
      let trendQuery;
      let trendData;

      switch (metric) {
        case 'enrollment':
          trendQuery = `
            SELECT
              DATE_TRUNC('${dateTrunc}', ce.enrollment_date) as period,
              COUNT(*) as new_enrollments,
              COUNT(DISTINCT ce.course_id) as courses_with_enrollments
            FROM course_enrollments ce
            WHERE ce.enrollment_date >= $1 AND ce.enrollment_date <= $2
            GROUP BY DATE_TRUNC('${dateTrunc}', ce.enrollment_date)
            ORDER BY period
          `;
          break;

        case 'grades':
          trendQuery = `
            SELECT
              DATE_TRUNC('${dateTrunc}', g.graded_at) as period,
              COUNT(*) as grades_count,
              COUNT(DISTINCT g.student_id) as unique_students,
              COUNT(DISTINCT ce.course_id) as unique_courses,
              ROUND(AVG(g.score / g.max_score * 100), 2) as average_score
            FROM grades g
            JOIN course_enrollments ce ON g.student_id = ce.student_id
            WHERE g.graded_at >= $1 AND g.graded_at <= $2
            GROUP BY DATE_TRUNC('${dateTrunc}', g.graded_at)
            ORDER BY period
          `;
          break;

        case 'attendance':
          trendQuery = `
            SELECT
              DATE_TRUNC('${dateTrunc}', ar.attendance_date) as period,
              COUNT(*) as attendance_records,
              COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) as present_count,
              COUNT(DISTINCT ar.student_id) as unique_students,
              COUNT(DISTINCT ar.course_id) as unique_courses,
              ROUND(
                (COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) * 100.0 / COUNT(*)), 2
              ) as attendance_rate
            FROM attendance_records ar
            WHERE ar.attendance_date >= $1 AND ar.attendance_date <= $2
            GROUP BY DATE_TRUNC('${dateTrunc}', ar.attendance_date)
            ORDER BY period
          `;
          break;

        default:
          return res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid metric specified'
            },
            timestamp: new Date().toISOString()
          });
      }

      const trendResult = await db.query(trendQuery, [fromDate, toDate]);

      trendData = {
        metric,
        timeRange,
        granularity,
        period: { from: fromDate, to: toDate },
        trends: trendResult.rows
      };

      res.json({
        success: true,
        data: trendData,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'getSystemTrends', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'TRENDS_FETCH_FAILED',
          message: 'Failed to fetch system trends'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

// GET /api/analytics/reports/generate - Generates and returns report data
router.get('/reports/generate',
  [
    query('reportType').optional().isIn(['course_performance', 'student_summary', 'attendance_report']).withMessage('Report type must be one of: course_performance, student_summary, attendance_report'),
    query('filters').optional().isJSON().withMessage('Filters must be valid JSON')
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { reportType = 'course_performance', filters = '{}' } = req.query;
      const parsedFilters = JSON.parse(filters);

      let reportData;

      switch (reportType) {
        case 'course_performance':
          // Generate course performance report
          const courseReportQuery = `
            SELECT
              c.id,
              c.course_code,
              c.title,
              COUNT(DISTINCT ce.student_id) as enrolled_students,
              COUNT(DISTINCT g.id) as total_grades,
              ROUND(AVG(g.score / g.max_score * 100), 2) as average_grade,
              COUNT(DISTINCT ar.id) as attendance_records
            FROM courses c
            LEFT JOIN course_enrollments ce ON c.id = ce.course_id AND ce.active = true
            LEFT JOIN grades g ON ce.student_id = g.student_id
            LEFT JOIN attendance_records ar ON ce.student_id = ar.student_id AND ce.course_id = ar.course_id
            WHERE c.active = true
            GROUP BY c.id, c.course_code, c.title
            ORDER BY average_grade DESC NULLS LAST
          `;

          const courseReportResult = await db.query(courseReportQuery);
          reportData = {
            reportType,
            generatedAt: new Date().toISOString(),
            courses: courseReportResult.rows,
            summary: {
              totalCourses: courseReportResult.rows.length,
              totalEnrollments: courseReportResult.rows.reduce((sum, row) => sum + parseInt(row.enrolled_students), 0),
              averageGradeAcrossCourses: courseReportResult.rows.reduce((sum, row) => sum + (parseFloat(row.average_grade) || 0), 0) / courseReportResult.rows.length
            }
          };
          break;

        case 'student_summary':
          // Generate student summary report
          const studentReportQuery = `
            SELECT
              s.id,
              s.student_id,
              s.first_name,
              s.last_name,
              s.email,
              COUNT(DISTINCT ce.course_id) as enrolled_courses,
              COUNT(DISTINCT g.id) as total_grades,
              ROUND(AVG(g.score / g.max_score * 100), 2) as average_grade,
              COUNT(DISTINCT ar.id) as attendance_records
            FROM students s
            LEFT JOIN course_enrollments ce ON s.id = ce.student_id AND ce.active = true
            LEFT JOIN grades g ON s.id = g.student_id
            LEFT JOIN attendance_records ar ON s.id = ar.student_id
            WHERE s.active = true
            GROUP BY s.id, s.student_id, s.first_name, s.last_name, s.email
            ORDER BY s.last_name, s.first_name
          `;

          const studentReportResult = await db.query(studentReportQuery);
          reportData = {
            reportType,
            generatedAt: new Date().toISOString(),
            students: studentReportResult.rows,
            summary: {
              totalStudents: studentReportResult.rows.length,
              averageCoursesPerStudent: studentReportResult.rows.reduce((sum, row) => sum + parseInt(row.enrolled_courses), 0) / studentReportResult.rows.length,
              averageGradeAcrossStudents: studentReportResult.rows.reduce((sum, row) => sum + (parseFloat(row.average_grade) || 0), 0) / studentReportResult.rows.filter(row => row.average_grade).length
            }
          };
          break;

        case 'attendance_report':
          // Generate attendance report
          const attendanceReportQuery = `
            SELECT
              c.course_code,
              c.title,
              COUNT(DISTINCT ar.student_id) as unique_students,
              COUNT(ar.id) as total_records,
              COUNT(CASE WHEN ar.status = 'present' THEN 1 END) as present_count,
              COUNT(CASE WHEN ar.status = 'absent' THEN 1 END) as absent_count,
              COUNT(CASE WHEN ar.status = 'late' THEN 1 END) as late_count,
              COUNT(CASE WHEN ar.status = 'excused' THEN 1 END) as excused_count,
              ROUND(
                (COUNT(CASE WHEN ar.status IN ('present', 'late') THEN 1 END) * 100.0 / COUNT(ar.id)), 2
              ) as attendance_rate
            FROM courses c
            LEFT JOIN attendance_records ar ON c.id = ar.course_id
            WHERE c.active = true
            GROUP BY c.id, c.course_code, c.title
            ORDER BY attendance_rate DESC
          `;

          const attendanceReportResult = await db.query(attendanceReportQuery);
          reportData = {
            reportType,
            generatedAt: new Date().toISOString(),
            courses: attendanceReportResult.rows,
            summary: {
              totalCoursesWithAttendance: attendanceReportResult.rows.length,
              overallAttendanceRate: attendanceReportResult.rows.reduce((sum, row) => sum + (parseFloat(row.attendance_rate) || 0), 0) / attendanceReportResult.rows.length,
              totalAttendanceRecords: attendanceReportResult.rows.reduce((sum, row) => sum + parseInt(row.total_records), 0)
            }
          };
          break;

        default:
          return res.status(400).json({
            success: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid report type specified'
            },
            timestamp: new Date().toISOString()
          });
      }

      res.json({
        success: true,
        data: reportData,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      logger.logError(error, { operation: 'generateReport', query: req.query });

      res.status(500).json({
        success: false,
        error: {
          code: 'REPORT_GENERATION_FAILED',
          message: 'Failed to generate report'
        },
        timestamp: new Date().toISOString()
      });
    }
  }
);

module.exports = router;