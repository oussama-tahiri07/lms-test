const { BaseAdapter, AdapterError } = require('./base');
const logger = require('../utils/logger');

class MoodleAdapter extends BaseAdapter {
  constructor(config) {
    super('moodle', config);
    this.validateConfiguration();
  }

  getRequiredConfigFields() {
    return ['baseUrl', 'apiToken'];
  }

  buildPaginatedUrl(baseUrl, page, options = {}) {
    // Moodle API uses different pagination approach
    const url = new URL(baseUrl);

    // Moodle typically uses 'limitfrom' and 'limitnum' for pagination
    const pageSize = this.getPageSize();
    const limitFrom = (page - 1) * pageSize;

    url.searchParams.set('limitfrom', limitFrom);
    url.searchParams.set('limitnum', pageSize);

    return url.toString();
  }

  getPageSize() {
    return 50; // Moodle typically has smaller page sizes
  }

  getHealthCheckUrl() {
    return `${this.config.baseUrl}/webservice/rest/server.php?wstoken=${this.config.apiToken}&wsfunction=core_webservice_get_site_info&moodlewsrestformat=json`;
  }

  async makeMoodleRequest(functionName, params = {}, token = null) {
    const wsToken = token || this.config.apiToken;
    const url = `${this.config.baseUrl}/webservice/rest/server.php`;

    const requestParams = {
      wstoken: wsToken,
      wsfunction: functionName,
      moodlewsrestformat: 'json',
      ...params
    };

    const searchParams = new URLSearchParams();
    Object.entries(requestParams).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach((item, index) => {
          searchParams.set(`${key}[${index}]`, item);
        });
      } else if (typeof value === 'object') {
        Object.entries(value).forEach(([objKey, objValue]) => {
          searchParams.set(`${key}[${objKey}]`, objValue);
        });
      } else {
        searchParams.set(key, value);
      }
    });

    const fullUrl = `${url}?${searchParams.toString()}`;

    try {
      return await this.makeRequest(fullUrl, { method: 'GET' }, wsToken);
    } catch (error) {
      if (error.status === 401) {
        throw new AdapterError('Moodle API token is invalid or expired', 401);
      }
      throw error;
    }
  }

  async extractData(options = {}, accessToken = null) {
    logger.logSync('info', 'Starting Moodle data extraction', { platform: 'moodle' });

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
          platform: 'moodle',
          error: courses.reason.message
        });
      }

      if (students.status === 'fulfilled') {
        extractedData.students = students.value;
      } else {
        logger.logSync('error', 'Failed to extract students', {
          platform: 'moodle',
          error: students.reason.message
        });
      }

      if (grades.status === 'fulfilled') {
        extractedData.grades = grades.value;
      } else {
        logger.logSync('error', 'Failed to extract grades', {
          platform: 'moodle',
          error: grades.reason.message
        });
      }

      if (submissions.status === 'fulfilled') {
        extractedData.submissions = submissions.value;
      } else {
        logger.logSync('error', 'Failed to extract submissions', {
          platform: 'moodle',
          error: submissions.reason.message
        });
      }

      if (attendance.status === 'fulfilled') {
        extractedData.attendance = attendance.value;
      } else {
        logger.logSync('error', 'Failed to extract attendance', {
          platform: 'moodle',
          error: attendance.reason.message
        });
      }

      logger.logSync('info', 'Moodle data extraction completed', {
        platform: 'moodle',
        courses: extractedData.courses.length,
        students: extractedData.students.length,
        grades: extractedData.grades.length,
        submissions: extractedData.submissions.length,
        attendance: extractedData.attendance.length
      });

      return extractedData;

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'extractData' });
      throw new AdapterError(`Moodle data extraction failed: ${error.message}`, 0);
    }
  }

  async getCourses(options = {}, accessToken = null) {
    try {
      const courses = await this.makeMoodleRequest('core_course_get_courses', {}, accessToken);

      return courses.map(course => this.normalizeCourse(course));

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'getCourses' });
      throw new AdapterError(`Failed to fetch Moodle courses: ${error.message}`, 0);
    }
  }

  async getStudents(options = {}, accessToken = null) {
    try {
      const { courseId } = options;

      if (!courseId) {
        // Get all courses first, then fetch students for each
        const courses = await this.getCourses(options, accessToken);
        const allStudents = [];

        for (const course of courses) {
          const courseStudents = await this.getStudentsForCourse(course.externalIds.moodle, accessToken);
          allStudents.push(...courseStudents);
        }

        return allStudents;
      } else {
        return await this.getStudentsForCourse(courseId, accessToken);
      }

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'getStudents' });
      throw new AdapterError(`Failed to fetch Moodle students: ${error.message}`, 0);
    }
  }

  async getStudentsForCourse(courseId, accessToken) {
    try {
      const enrolledUsers = await this.makeMoodleRequest(
        'core_enrol_get_enrolled_users',
        { courseid: courseId },
        accessToken
      );

      return enrolledUsers
        .filter(user => user.roles.some(role => role.shortname === 'student'))
        .map(user => this.normalizeStudent(user));

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'getStudentsForCourse', courseId });
      throw new AdapterError(`Failed to fetch students for course ${courseId}: ${error.message}`, 0);
    }
  }

  async getGrades(options = {}, accessToken = null) {
    try {
      const { courseId, userId } = options;

      if (!courseId) {
        throw new AdapterError('Course ID is required for fetching grades', 400);
      }

      const grades = await this.makeMoodleRequest(
        'gradereport_user_get_grade_items',
        { courseid: courseId, userid: userId || 0 },
        accessToken
      );

      return grades.usergrades?.map(grade => this.normalizeGrade(grade, courseId, userId)) || [];

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'getGrades' });
      throw new AdapterError(`Failed to fetch Moodle grades: ${error.message}`, 0);
    }
  }

  async getSubmissions(options = {}, accessToken = null) {
    try {
      const { courseId, assignmentId } = options;

      if (!courseId) {
        throw new AdapterError('Course ID is required for fetching submissions', 400);
      }

      // Get assignments first
      const assignments = await this.makeMoodleRequest(
        'mod_assign_get_assignments',
        { courseids: [courseId] },
        accessToken
      );

      const allSubmissions = [];

      for (const courseAssignment of assignments.courses?.[0]?.assignments || []) {
        if (assignmentId && courseAssignment.id !== parseInt(assignmentId)) {
          continue;
        }

        try {
          const submissions = await this.makeMoodleRequest(
            'mod_assign_get_submissions',
            { assignmentids: [courseAssignment.id] },
            accessToken
          );

          const assignmentSubmissions = submissions.assignments?.[0]?.submissions || [];
          allSubmissions.push(...assignmentSubmissions.map(submission =>
            this.normalizeSubmission(submission, courseAssignment.id, courseId)
          ));

        } catch (submissionError) {
          logger.logSync('warn', `Failed to fetch submissions for assignment ${courseAssignment.id}`, {
            platform: 'moodle',
            error: submissionError.message
          });
        }
      }

      return allSubmissions;

    } catch (error) {
      logger.logError(error, { platform: 'moodle', operation: 'getSubmissions' });
      throw new AdapterError(`Failed to fetch Moodle submissions: ${error.message}`, 0);
    }
  }

  async getAttendance(options = {}, accessToken = null) {
    try {
      const { courseId } = options;

      if (!courseId) {
        logger.logSync('warn', 'Course ID required for attendance data, returning empty array', {
          platform: 'moodle'
        });
        return [];
      }

      // Moodle attendance functionality often requires custom plugins
      // This is a basic implementation that may need customization
      const attendanceData = await this.makeMoodleRequest(
        'mod_attendance_get_sessions',
        { courseid: courseId },
        accessToken
      );

      return attendanceData.map(session => this.normalizeAttendance(session, courseId));

    } catch (error) {
      // Attendance might not be available or plugin might not be installed
      logger.logSync('warn', 'Moodle attendance data not available or plugin not installed', {
        platform: 'moodle',
        error: error.message
      });
      return [];
    }
  }

  normalizeCourse(rawCourse) {
    return {
      externalId: rawCourse.id.toString(),
      title: rawCourse.fullname || rawCourse.shortname,
      code: rawCourse.shortname,
      description: rawCourse.summary,
      startDate: rawCourse.startdate ? new Date(rawCourse.startdate * 1000) : null,
      endDate: rawCourse.enddate ? new Date(rawCourse.enddate * 1000) : null,
      category: rawCourse.categoryname,
      format: rawCourse.format,
      visible: rawCourse.visible === 1,
      externalIds: {
        moodle: rawCourse.id.toString()
      }
    };
  }

  normalizeStudent(rawUser) {
    return {
      externalId: rawUser.id.toString(),
      email: rawUser.email,
      firstName: rawUser.firstname,
      lastName: rawUser.lastname,
      username: rawUser.username,
      studentId: rawUser.idnumber || rawUser.username,
      active: rawUser.suspended !== 1 && rawUser.deleted !== 1,
      profileImageUrl: rawUser.profileimageurl,
      timezone: rawUser.timezone,
      lang: rawUser.lang,
      lastAccess: rawUser.lastaccess ? new Date(rawUser.lastaccess * 1000) : null,
      externalIds: {
        moodle: rawUser.id.toString()
      }
    };
  }

  normalizeGrade(rawGrade, courseId, userId) {
    return {
      externalId: `${rawGrade.id}`,
      studentId: userId?.toString() || rawGrade.userid?.toString(),
      courseId: courseId.toString(),
      assignmentName: rawGrade.itemname,
      score: parseFloat(rawGrade.gradeformatted) || 0,
      maxScore: parseFloat(rawGrade.grademax) || 100,
      percentage: rawGrade.percentage ? parseFloat(rawGrade.percentage) : null,
      gradedAt: rawGrade.dategraded ? new Date(rawGrade.dategraded * 1000) : null,
      feedback: rawGrade.feedback,
      gradeType: rawGrade.itemtype,
      externalIds: {
        moodle: rawGrade.id.toString()
      }
    };
  }

  normalizeSubmission(rawSubmission, assignmentId, courseId) {
    return {
      externalId: rawSubmission.id.toString(),
      studentId: rawSubmission.userid?.toString(),
      assignmentId: assignmentId.toString(),
      courseId: courseId.toString(),
      submittedAt: rawSubmission.timecreated ? new Date(rawSubmission.timecreated * 1000) : null,
      modifiedAt: rawSubmission.timemodified ? new Date(rawSubmission.timemodified * 1000) : null,
      status: rawSubmission.status || 'unknown',
      files: rawSubmission.files?.map(file => ({
        filename: file.filename,
        filepath: file.filepath,
        filesize: file.filesize,
        mimetype: file.mimetype,
        url: file.url
      })) || [],
      textContent: rawSubmission.onlinetext,
      plugins: rawSubmission.plugins,
      externalIds: {
        moodle: rawSubmission.id.toString()
      }
    };
  }

  normalizeAttendance(rawSession, courseId) {
    return {
      externalId: rawSession.id.toString(),
      courseId: courseId.toString(),
      sessionDate: rawSession.sessdate ? new Date(rawSession.sessdate * 1000) : null,
      duration: rawSession.duration ? parseInt(rawSession.duration) : null,
      description: rawSession.description,
      status: rawSession.status || 'unknown',
      externalIds: {
        moodle: rawSession.id.toString()
      }
    };
  }
}

module.exports = MoodleAdapter;