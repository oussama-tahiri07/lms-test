const { BaseAdapter, AdapterError } = require('./base');
const logger = require('../utils/logger');

class CanvasAdapter extends BaseAdapter {
  constructor(config) {
    super('canvas', config);
    this.validateConfiguration();
  }

  getRequiredConfigFields() {
    return ['baseUrl'];
  }

  buildPaginatedUrl(baseUrl, page, options = {}) {
    const url = new URL(baseUrl);
    const pageSize = this.getPageSize();

    // Canvas uses 1-based pagination and per_page parameter
    url.searchParams.set('page', page);
    url.searchParams.set('per_page', pageSize);

    return url.toString();
  }

  getPageSize() {
    return 100; // Canvas supports up to 100 items per page
  }

  getHealthCheckUrl() {
    return `${this.config.baseUrl}/api/v1/ping`;
  }

  async makeCanvasRequest(endpoint, options = {}, accessToken) {
    const url = endpoint.startsWith('http')
      ? endpoint
      : `${this.config.baseUrl}/api/v1/${endpoint}`;

    return await this.makeRequest(url, options, accessToken);
  }

  async extractData(options = {}, accessToken) {
    logger.logSync('info', 'Starting Canvas data extraction', { platform: 'canvas' });

    const extractedData = {
      courses: [],
      students: [],
      grades: [],
      submissions: [],
      attendance: []
    };

    try {
      // Extract data in parallel with controlled concurrency
      const extractionTasks = [
        this.getCourses(options, accessToken),
        this.getStudents(options, accessToken),
        this.getGrades(options, accessToken),
        this.getSubmissions(options, accessToken),
        this.getAttendance(options, accessToken)
      ];

      const [courses, students, grades, submissions, attendance] = await Promise.allSettled(
        extractionTasks
      );

      // Handle results
      if (courses.status === 'fulfilled') {
        extractedData.courses = courses.value;
      } else {
        logger.logSync('error', 'Failed to extract courses', {
          platform: 'canvas',
          error: courses.reason.message
        });
      }

      if (students.status === 'fulfilled') {
        extractedData.students = students.value;
      } else {
        logger.logSync('error', 'Failed to extract students', {
          platform: 'canvas',
          error: students.reason.message
        });
      }

      if (grades.status === 'fulfilled') {
        extractedData.grades = grades.value;
      } else {
        logger.logSync('error', 'Failed to extract grades', {
          platform: 'canvas',
          error: grades.reason.message
        });
      }

      if (submissions.status === 'fulfilled') {
        extractedData.submissions = submissions.value;
      } else {
        logger.logSync('error', 'Failed to extract submissions', {
          platform: 'canvas',
          error: submissions.reason.message
        });
      }

      if (attendance.status === 'fulfilled') {
        extractedData.attendance = attendance.value;
      } else {
        logger.logSync('error', 'Failed to extract attendance', {
          platform: 'canvas',
          error: attendance.reason.message
        });
      }

      logger.logSync('info', 'Canvas data extraction completed', {
        platform: 'canvas',
        courses: extractedData.courses.length,
        students: extractedData.students.length,
        grades: extractedData.grades.length,
        submissions: extractedData.submissions.length,
        attendance: extractedData.attendance.length
      });

      return extractedData;

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'extractData' });
      throw new AdapterError(`Canvas data extraction failed: ${error.message}`, 0);
    }
  }

  async getCourses(options = {}, accessToken) {
    try {
      const { enrollmentState = 'active', include = ['teachers', 'term', 'total_students'] } = options;

      const endpoint = `courses?enrollment_state=${enrollmentState}&include=${include.join(',')}`;

      const courses = await this.handlePaginatedRequest(
        endpoint,
        { method: 'GET' },
        accessToken
      );

      return courses.map(course => this.normalizeCourse(course));

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getCourses' });
      throw new AdapterError(`Failed to fetch Canvas courses: ${error.message}`, 0);
    }
  }

  async getStudents(options = {}, accessToken) {
    try {
      const { courseId, enrollmentType = 'student' } = options;

      if (!courseId) {
        // Get all courses first, then fetch students for each
        const courses = await this.getCourses(options, accessToken);
        const allStudents = new Map(); // Use Map to deduplicate students

        for (const course of courses) {
          try {
            const courseStudents = await this.getStudentsForCourse(course.externalIds.canvas, accessToken);

            // Deduplicate students across courses
            courseStudents.forEach(student => {
              if (!allStudents.has(student.externalId)) {
                allStudents.set(student.externalId, student);
              }
            });
          } catch (courseError) {
            logger.logSync('warn', `Failed to fetch students for course ${course.externalIds.canvas}`, {
              platform: 'canvas',
              error: courseError.message
            });
          }
        }

        return Array.from(allStudents.values());
      } else {
        return await this.getStudentsForCourse(courseId, accessToken, enrollmentType);
      }

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getStudents' });
      throw new AdapterError(`Failed to fetch Canvas students: ${error.message}`, 0);
    }
  }

  async getStudentsForCourse(courseId, accessToken, enrollmentType = 'student') {
    try {
      const endpoint = `courses/${courseId}/enrollments?type[]=${enrollmentType}&include[]=user`;

      const enrollments = await this.handlePaginatedRequest(
        endpoint,
        { method: 'GET' },
        accessToken
      );

      return enrollments
        .filter(enrollment => enrollment.user && enrollment.role === enrollmentType)
        .map(enrollment => this.normalizeStudent(enrollment.user, enrollment));

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getStudentsForCourse', courseId });
      throw new AdapterError(`Failed to fetch students for course ${courseId}: ${error.message}`, 0);
    }
  }

  async getGrades(options = {}, accessToken) {
    try {
      const { courseId, assignmentId, userId } = options;

      if (!courseId && !assignmentId) {
        throw new AdapterError('Either course ID or assignment ID is required for fetching grades', 400);
      }

      let endpoint;
      if (assignmentId) {
        endpoint = `courses/${courseId}/assignments/${assignmentId}/submissions`;
      } else {
        endpoint = `courses/${courseId}/assignments`;
      }

      if (userId) {
        endpoint += `?user_ids[]=${userId}`;
      }

      let gradesData;
      if (assignmentId) {
        // Get submissions for specific assignment
        const submissions = await this.handlePaginatedRequest(
          endpoint,
          { method: 'GET' },
          accessToken
        );

        gradesData = submissions.map(submission => ({
          ...submission,
          assignment_id: assignmentId,
          course_id: courseId
        }));
      } else {
        // Get all assignments with submissions
        const assignments = await this.handlePaginatedRequest(
          endpoint,
          { method: 'GET' },
          accessToken
        );

        const allGrades = [];
        for (const assignment of assignments) {
          try {
            const submissions = await this.getAssignmentSubmissions(courseId, assignment.id, accessToken);
            allGrades.push(...submissions);
          } catch (submissionError) {
            logger.logSync('warn', `Failed to fetch submissions for assignment ${assignment.id}`, {
              platform: 'canvas',
              error: submissionError.message
            });
          }
        }
        gradesData = allGrades;
      }

      return gradesData.map(grade => this.normalizeGrade(grade));

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getGrades' });
      throw new AdapterError(`Failed to fetch Canvas grades: ${error.message}`, 0);
    }
  }

  async getAssignmentSubmissions(courseId, assignmentId, accessToken) {
    const endpoint = `courses/${courseId}/assignments/${assignmentId}/submissions`;

    return await this.handlePaginatedRequest(
      endpoint,
      { method: 'GET' },
      accessToken
    );
  }

  async getSubmissions(options = {}, accessToken) {
    try {
      const { courseId, assignmentId, userId } = options;

      if (!courseId || !assignmentId) {
        throw new AdapterError('Both course ID and assignment ID are required for fetching submissions', 400);
      }

      const endpoint = `courses/${courseId}/assignments/${assignmentId}/submissions`;
      if (userId) {
        endpoint += `?user_ids[]=${userId}`;
      }

      const submissions = await this.handlePaginatedRequest(
        endpoint,
        { method: 'GET' },
        accessToken,
        null
      );

      return submissions.map(submission => this.normalizeSubmission(submission));

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getSubmissions' });
      throw new AdapterError(`Failed to fetch Canvas submissions: ${error.message}`, 0);
    }
  }

  async getAttendance(options = {}, accessToken) {
    try {
      const { courseId, studentId } = options;

      if (!courseId) {
        logger.logSync('warn', 'Course ID required for attendance data, returning empty array', {
          platform: 'canvas'
        });
        return [];
      }

      // Canvas attendance data structure depends on the attendance tool being enabled
      const endpoint = `courses/${courseId}/attendance`;

      try {
        const attendanceData = await this.handlePaginatedRequest(
          endpoint,
          { method: 'GET' },
          accessToken
        );

        return attendanceData.map(attendance => this.normalizeAttendance(attendance, courseId));

      } catch (attendanceError) {
        // Attendance tool might not be enabled
        logger.logSync('warn', 'Canvas attendance data not available or attendance tool not enabled', {
          platform: 'canvas',
          courseId,
          error: attendanceError.message
        });
        return [];
      }

    } catch (error) {
      logger.logError(error, { platform: 'canvas', operation: 'getAttendance' });
      throw new AdapterError(`Failed to fetch Canvas attendance: ${error.message}`, 0);
    }
  }

  normalizeCourse(rawCourse) {
    return {
      externalId: rawCourse.id.toString(),
      title: rawCourse.name,
      code: rawCourse.course_code,
      description: rawCourse.description,
      startDate: rawCourse.start_at ? new Date(rawCourse.start_at) : null,
      endDate: rawCourse.end_at ? new Date(rawCourse.end_at) : null,
      semester: rawCourse.term?.name,
      instructor: rawCourse.teachers?.map(teacher => teacher.display_name).join(', '),
      totalStudents: rawCourse.total_students || 0,
      workflowState: rawCourse.workflow_state,
      externalIds: {
        canvas: rawCourse.id.toString()
      }
    };
  }

  normalizeStudent(rawUser, enrollment = {}) {
    return {
      externalId: rawUser.id.toString(),
      email: rawUser.email,
      firstName: rawUser.first_name,
      lastName: rawUser.last_name,
      username: rawUser.login_id || rawUser.email,
      studentId: rawUser.sis_user_id || rawUser.id.toString(),
      active: rawUser.enrollment_state === 'active',
      enrollmentState: enrollment.enrollment_state,
      role: enrollment.role,
      sectionId: enrollment.course_section_id,
      profileImageUrl: rawUser.avatar_url,
      timezone: rawUser.time_zone,
      locale: rawUser.locale,
      lastLogin: rawUser.last_login ? new Date(rawUser.last_login) : null,
      externalIds: {
        canvas: rawUser.id.toString()
      }
    };
  }

  normalizeGrade(rawGrade) {
    return {
      externalId: rawGrade.id.toString(),
      studentId: rawGrade.user_id?.toString(),
      courseId: rawGrade.course_id?.toString(),
      assignmentId: rawGrade.assignment_id?.toString(),
      assignmentName: rawGrade.assignment?.name,
      score: rawGrade.score,
      maxScore: rawGrade.assignment?.points_possible || 100,
      percentage: rawGrade.score && rawGrade.assignment?.points_possible
        ? (rawGrade.score / rawGrade.assignment.points_possible) * 100
        : null,
      submittedAt: rawGrade.submitted_at ? new Date(rawGrade.submitted_at) : null,
      gradedAt: rawGrade.graded_at ? new Date(rawGrade.graded_at) : null,
      graderId: rawGrade.grader_id?.toString(),
      feedback: rawGrade.submission_comments?.map(comment => comment.comment).join('\n'),
      workflowState: rawGrade.workflow_state,
      excused: rawGrade.excused || false,
      late: rawGrade.late || false,
      missing: rawGrade.missing || false,
      externalIds: {
        canvas: rawGrade.id.toString()
      }
    };
  }

  normalizeSubmission(rawSubmission) {
    return {
      externalId: rawSubmission.id.toString(),
      studentId: rawSubmission.user_id?.toString(),
      assignmentId: rawSubmission.assignment_id?.toString(),
      courseId: rawSubmission.course_id?.toString(),
      submittedAt: rawSubmission.submitted_at ? new Date(rawSubmission.submitted_at) : null,
      gradedAt: rawSubmission.graded_at ? new Date(rawSubmission.graded_at) : null,
      status: rawSubmission.workflow_state,
      score: rawSubmission.score,
      late: rawSubmission.late || false,
      missing: rawSubmission.missing || false,
      excused: rawSubmission.excused || false,
      attachments: rawSubmission.attachments?.map(attachment => ({
        id: attachment.id.toString(),
        filename: attachment.filename,
        displayName: attachment.display_name,
        url: attachment.url,
        size: attachment.size,
        createdAt: attachment.created_at ? new Date(attachment.created_at) : null
      })) || [],
      body: rawSubmission.body,
      url: rawSubmission.url,
      previewUrl: rawSubmission.preview_url,
      externalIds: {
        canvas: rawSubmission.id.toString()
      }
    };
  }

  normalizeAttendance(rawAttendance, courseId) {
    return {
      externalId: rawAttendance.id?.toString(),
      courseId: courseId.toString(),
      studentId: rawAttendance.student_id?.toString(),
      attendanceDate: rawAttendance.date ? new Date(rawAttendance.date) : null,
      status: rawAttendance.status,
      tardy: rawAttendance.tardy || false,
      absent: rawAttendance.absent || false,
      minutesLate: rawAttendance.minutes_late,
      externalIds: {
        canvas: rawAttendance.id?.toString()
      }
    };
  }
}

module.exports = CanvasAdapter;