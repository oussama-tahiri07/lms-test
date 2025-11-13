const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');

class CourseNormalizer {
  normalize(rawCourse, platform) {
    try {
      const normalized = {
        id: this.getOrCreateId(rawCourse),
        courseCode: this.normalizeCourseCode(rawCourse),
        title: this.normalizeTitle(rawCourse),
        externalIds: this.normalizeExternalIds(rawCourse, platform),
        semester: this.normalizeSemester(rawCourse),
        startDate: this.normalizeStartDate(rawCourse),
        endDate: this.normalizeEndDate(rawCourse),
        instructor: this.normalizeInstructor(rawCourse),
        metadata: {
          ...this.extractMetadata(rawCourse),
          platform,
          normalizedAt: new Date().toISOString()
        }
      };

      // Add optional fields if available
      const optionalFields = [
        'description', 'category', 'department', 'credits', 'maxStudents',
        'totalStudents', 'workflowState', 'format', 'visible'
      ];

      optionalFields.forEach(field => {
        if (rawCourse[field] !== undefined && rawCourse[field] !== null) {
          normalized[field] = rawCourse[field];
        }
      });

      return this.validateCourse(normalized);

    } catch (error) {
      logger.logSync('warn', `Failed to normalize course: ${error.message}`, {
        platform,
        rawCourse: this.sanitizeForLogging(rawCourse)
      });
      throw new Error(`Course normalization failed: ${error.message}`);
    }
  }

  getOrCreateId(rawCourse) {
    return rawCourse.id || uuidv4();
  }

  normalizeCourseCode(rawCourse) {
    const possibleFields = ['courseCode', 'course_code', 'code', 'shortname'];

    for (const field of possibleFields) {
      if (rawCourse[field] && typeof rawCourse[field] === 'string') {
        return rawCourse[field].trim();
      }
    }

    // Generate from title if no code found
    if (rawCourse.title || rawCourse.name || rawCourse.fullname) {
      const title = rawCourse.title || rawCourse.name || rawCourse.fullname;
      return title.trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '_')
        .substring(0, 20);
    }

    throw new Error('Valid course code is required for course');
  }

  normalizeTitle(rawCourse) {
    const possibleFields = ['title', 'name', 'fullname', 'display_name'];

    for (const field of possibleFields) {
      if (rawCourse[field] && typeof rawCourse[field] === 'string') {
        return rawCourse[field].trim();
      }
    }

    throw new Error('Valid title is required for course');
  }

  normalizeExternalIds(rawCourse, platform) {
    const externalIds = { ...rawCourse.externalIds };

    // Add the specific platform external ID if not already present
    if (rawCourse.externalId && !externalIds[platform]) {
      externalIds[platform] = rawCourse.externalId;
    }

    // Add ID-based external IDs for common fields
    const idFields = {
      moodle: ['id', 'courseid'],
      canvas: ['id', 'course_id'],
      generic: ['id']
    };

    const platformFields = idFields[platform] || idFields.generic;
    for (const field of platformFields) {
      if (rawCourse[field] && !externalIds[platform]) {
        externalIds[platform] = rawCourse[field].toString();
        break;
      }
    }

    return externalIds;
  }

  normalizeSemester(rawCourse) {
    const possibleFields = ['semester', 'term', 'term_name'];

    for (const field of possibleFields) {
      if (rawCourse[field] && typeof rawCourse[field] === 'string') {
        return rawCourse[field].trim();
      }
    }

    // Try to derive from term object
    if (rawCourse.term?.name) {
      return rawCourse.term.name.trim();
    }

    // Derive from start date
    if (rawCourse.startDate || rawCourse.start_at || rawCourse.startdate) {
      const startDate = new Date(
        rawCourse.startDate || rawCourse.start_at || (rawCourse.startdate * 1000)
      );
      if (!isNaN(startDate.getTime())) {
        const year = startDate.getFullYear();
        const month = startDate.getMonth();

        // Determine semester from month
        if (month >= 0 && month <= 4) {
          return `Spring ${year}`;
        } else if (month >= 5 && month <= 7) {
          return `Summer ${year}`;
        } else if (month >= 8 && month <= 11) {
          return `Fall ${year}`;
        }
      }
    }

    return null; // Semester is optional
  }

  normalizeStartDate(rawCourse) {
    const dateFields = ['startDate', 'start_at', 'startdate', 'start_date'];

    for (const field of dateFields) {
      if (rawCourse[field]) {
        const date = new Date(
          field.includes('startdate') ? rawCourse[field] * 1000 : rawCourse[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Start date is optional
  }

  normalizeEndDate(rawCourse) {
    const dateFields = ['endDate', 'end_at', 'enddate', 'end_date'];

    for (const field of dateFields) {
      if (rawCourse[field]) {
        const date = new Date(
          field.includes('enddate') ? rawCourse[field] * 1000 : rawCourse[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // End date is optional
  }

  normalizeInstructor(rawCourse) {
    const possibleFields = ['instructor', 'teacher', 'professor', 'facilitator'];

    for (const field of possibleFields) {
      if (rawCourse[field]) {
        if (typeof rawCourse[field] === 'string') {
          return rawCourse[field].trim();
        }
        if (Array.isArray(rawCourse[field])) {
          return rawCourse[field]
            .map(person => (typeof person === 'string' ? person : person.name || person.display_name))
            .filter(Boolean)
            .join(', ');
        }
      }
    }

    // Try to extract from teachers array (Canvas)
    if (rawCourse.teachers && Array.isArray(rawCourse.teachers)) {
      const teacherNames = rawCourse.teachers
        .map(teacher => teacher.display_name || teacher.name)
        .filter(Boolean);
      if (teacherNames.length > 0) {
        return teacherNames.join(', ');
      }
    }

    return null; // Instructor is optional
  }

  extractMetadata(rawCourse) {
    const metadata = { ...rawCourse.metadata };

    // Extract commonly useful metadata fields
    const metadataFields = [
      'categoryname', 'format', 'visible', 'showgrades', 'groupmode',
      'groupmodeforce', 'enablecompletion', 'completionstartonenrol',
      'lang', 'theme', 'timecreated', 'timemodified', 'calendartype',
      'workflow_state', 'public_description', 'course_code'
    ];

    metadataFields.forEach(field => {
      if (rawCourse[field] !== undefined) {
        metadata[field] = rawCourse[field];
      }
    });

    return metadata;
  }

  validateCourse(normalizedCourse) {
    const requiredFields = ['id', 'courseCode', 'title'];
    const missingFields = requiredFields.filter(field => !normalizedCourse[field]);

    if (missingFields.length > 0) {
      throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }

    // Validate date logic
    if (normalizedCourse.startDate && normalizedCourse.endDate) {
      if (normalizedCourse.startDate >= normalizedCourse.endDate) {
        throw new Error('Start date must be before end date');
      }
    }

    return normalizedCourse;
  }

  sanitizeForLogging(rawCourse) {
    // Remove potentially sensitive information before logging
    const sanitized = { ...rawCourse };
    delete sanitized.description;
    delete sanitized.public_description;

    return sanitized;
  }

  // Merge multiple course records (useful for when same course appears with different data)
  mergeCourses(courses) {
    if (!Array.isArray(courses) || courses.length === 0) {
      return [];
    }

    const courseMap = new Map();

    courses.forEach(course => {
      const key = course.courseCode || course.title;

      if (courseMap.has(key)) {
        const existing = courseMap.get(key);

        // Merge external IDs
        existing.externalIds = {
          ...existing.externalIds,
          ...course.externalIds
        };

        // Merge metadata
        existing.metadata = {
          ...existing.metadata,
          ...course.metadata
        };

        // Keep most complete data
        if (!existing.description && course.description) {
          existing.description = course.description;
        }
        if (!existing.instructor && course.instructor) {
          existing.instructor = course.instructor;
        }
        if (!existing.semester && course.semester) {
          existing.semester = course.semester;
        }

        // Update student count if higher
        if (course.totalStudents && (!existing.totalStudents || course.totalStudents > existing.totalStudents)) {
          existing.totalStudents = course.totalStudents;
        }

      } else {
        courseMap.set(key, { ...course });
      }
    });

    return Array.from(courseMap.values());
  }

  // Denormalize course data for specific platform export
  denormalizeForPlatform(normalizedCourse, targetPlatform) {
    const denormalized = {
      id: normalizedCourse.externalIds[targetPlatform] || normalizedCourse.id,
      name: normalizedCourse.title
    };

    switch (targetPlatform) {
      case 'moodle':
        denormalized.fullname = normalizedCourse.title;
        denormalized.shortname = normalizedCourse.courseCode;
        denormalized.categoryid = normalizedCourse.metadata.categoryid || 1;
        denormalized.summary = normalizedCourse.description || '';
        denormalized.format = normalizedCourse.format || 'topics';
        denormalized.showgrades = normalizedCourse.showgrades !== false;
        denormalized.visible = normalizedCourse.visible !== false;
        if (normalizedCourse.startDate) {
          denormalized.startdate = Math.floor(normalizedCourse.startDate.getTime() / 1000);
        }
        if (normalizedCourse.endDate) {
          denormalized.enddate = Math.floor(normalizedCourse.endDate.getTime() / 1000);
        }
        break;

      case 'canvas':
        denormalized.course_code = normalizedCourse.courseCode;
        denormalized.name = normalizedCourse.title;
        denormalized.description = normalizedCourse.description || '';
        denormalized.sis_course_id = normalizedCourse.courseCode;
        denormalized.term_id = normalizedCourse.metadata.term_id;
        denormalized.start_at = normalizedCourse.startDate?.toISOString();
        denormalized.end_at = normalizedCourse.endDate?.toISOString();
        denormalized.workflow_state = normalizedCourse.workflowState || 'available';
        break;

      default:
        // Generic format
        denormalized.code = normalizedCourse.courseCode;
        denormalized.title = normalizedCourse.title;
        break;
    }

    return denormalized;
  }
}

module.exports = new CourseNormalizer();