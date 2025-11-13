const studentNormalizer = require('./student');
const courseNormalizer = require('./course');
const gradeNormalizer = require('./grade');
const submissionNormalizer = require('./submission');
const attendanceNormalizer = require('./attendance');
const logger = require('../utils/logger');

class DataNormalizer {
  constructor() {
    this.normalizers = {
      student: studentNormalizer,
      course: courseNormalizer,
      grade: gradeNormalizer,
      submission: submissionNormalizer,
      attendance: attendanceNormalizer
    };
  }

  async normalizePlatformData(platformData, platform) {
    try {
      logger.logSync('info', `Normalizing data for platform: ${platform}`, {
        platform,
        dataTypes: Object.keys(platformData)
      });

      const normalizedData = {
        students: [],
        courses: [],
        gradeItems: [],
        grades: [],
        submissions: [],
        attendanceRecords: []
      };

      // Normalize each data type
      if (platformData.courses && platformData.courses.length > 0) {
        normalizedData.courses = await this.normalizeData(
          'course',
          platformData.courses,
          platform
        );
      }

      if (platformData.students && platformData.students.length > 0) {
        normalizedData.students = await this.normalizeData(
          'student',
          platformData.students,
          platform
        );
      }

      if (platformData.grades && platformData.grades.length > 0) {
        const { gradeItems, grades } = await this.normalizeGrades(
          platformData.grades,
          platform
        );
        normalizedData.gradeItems = gradeItems;
        normalizedData.grades = grades;
      }

      if (platformData.submissions && platformData.submissions.length > 0) {
        const { gradeItems, submissions } = await this.normalizeSubmissions(
          platformData.submissions,
          platform
        );

        // Merge grade items from submissions with existing ones
        normalizedData.gradeItems = this.mergeGradeItems(
          normalizedData.gradeItems,
          gradeItems
        );
        normalizedData.submissions = submissions;
      }

      if (platformData.attendance && platformData.attendance.length > 0) {
        normalizedData.attendanceRecords = await this.normalizeData(
          'attendance',
          platformData.attendance,
          platform
        );
      }

      // Generate UUIDs and validate data
      this.enhanceNormalizedData(normalizedData, platform);

      logger.logSync('info', `Data normalization completed for platform: ${platform}`, {
        platform,
        normalizedCounts: {
          students: normalizedData.students.length,
          courses: normalizedData.courses.length,
          gradeItems: normalizedData.gradeItems.length,
          grades: normalizedData.grades.length,
          submissions: normalizedData.submissions.length,
          attendanceRecords: normalizedData.attendanceRecords.length
        }
      });

      return normalizedData;

    } catch (error) {
      logger.logError(error, {
        platform,
        operation: 'normalizePlatformData'
      });
      throw new Error(`Data normalization failed for ${platform}: ${error.message}`);
    }
  }

  async normalizeData(dataType, rawDataArray, platform) {
    const normalizer = this.normalizers[dataType];
    if (!normalizer) {
      throw new Error(`No normalizer found for data type: ${dataType}`);
    }

    try {
      const normalizedResults = await Promise.allSettled(
        rawDataArray.map(rawData => normalizer.normalize(rawData, platform))
      );

      const normalizedData = [];
      const errors = [];

      normalizedResults.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          normalizedData.push(result.value);
        } else {
          errors.push({
            index,
            error: result.reason.message,
            data: rawDataArray[index]
          });
        }
      });

      if (errors.length > 0) {
        logger.logSync('warn', `${errors.length} ${dataType} records failed normalization`, {
          platform,
          errors: errors.slice(0, 5) // Log first 5 errors
        });
      }

      return normalizedData;

    } catch (error) {
      logger.logError(error, {
        platform,
        dataType,
        operation: 'normalizeData'
      });
      throw error;
    }
  }

  async normalizeGrades(rawGrades, platform) {
    const gradeItems = [];
    const grades = [];

    // First pass: Create unique grade items
    const gradeItemMap = new Map();

    for (const rawGrade of rawGrades) {
      try {
        const normalizedGrade = await this.normalizers.grade.normalize(rawGrade, platform);
        const gradeItemKey = this.getGradeItemKey(normalizedGrade);

        if (!gradeItemMap.has(gradeItemKey)) {
          const gradeItem = this.createGradeItemFromGrade(normalizedGrade);
          gradeItemMap.set(gradeItemKey, gradeItem);
        }

        normalizedGrade.gradeItemId = gradeItemMap.get(gradeItemKey).id;
        grades.push(normalizedGrade);

      } catch (error) {
        logger.logSync('warn', `Failed to normalize grade: ${error.message}`, {
          platform,
          rawGrade
        });
      }
    }

    return {
      gradeItems: Array.from(gradeItemMap.values()),
      grades
    };
  }

  async normalizeSubmissions(rawSubmissions, platform) {
    const gradeItems = [];
    const submissions = [];

    // First pass: Create unique grade items from submissions
    const gradeItemMap = new Map();

    for (const rawSubmission of rawSubmissions) {
      try {
        const normalizedSubmission = await this.normalizers.submission.normalize(rawSubmission, platform);
        const gradeItemKey = this.getGradeItemKeyFromSubmission(normalizedSubmission);

        if (!gradeItemMap.has(gradeItemKey)) {
          const gradeItem = this.createGradeItemFromSubmission(normalizedSubmission);
          gradeItemMap.set(gradeItemKey, gradeItem);
        }

        normalizedSubmission.gradeItemId = gradeItemMap.get(gradeItemKey).id;
        submissions.push(normalizedSubmission);

      } catch (error) {
        logger.logSync('warn', `Failed to normalize submission: ${error.message}`, {
          platform,
          rawSubmission
        });
      }
    }

    return {
      gradeItems: Array.from(gradeItemMap.values()),
      submissions
    };
  }

  getGradeItemKey(normalizedGrade) {
    return `${normalizedGrade.courseId}-${normalizedGrade.assignmentId || normalizedGrade.assignmentName}`;
  }

  getGradeItemKeyFromSubmission(normalizedSubmission) {
    return `${normalizedSubmission.courseId}-${normalizedSubmission.assignmentId}`;
  }

  createGradeItemFromGrade(normalizedGrade) {
    return {
      id: this.generateUUID(),
      courseId: normalizedGrade.courseId,
      name: normalizedGrade.assignmentName || 'Unknown Assignment',
      description: normalizedGrade.description || null,
      category: normalizedGrade.category || null,
      maxScore: normalizedGrade.maxScore,
      weight: normalizedGrade.weight || null,
      dueDate: normalizedGrade.dueDate || null,
      externalIds: normalizedGrade.externalIds,
      metadata: {
        source: 'grade',
        platform: normalizedGrade.platform,
        extractedAt: new Date().toISOString()
      }
    };
  }

  createGradeItemFromSubmission(normalizedSubmission) {
    return {
      id: this.generateUUID(),
      courseId: normalizedSubmission.courseId,
      name: normalizedSubmission.assignmentName || 'Unknown Assignment',
      description: normalizedSubmission.description || null,
      category: normalizedSubmission.category || null,
      maxScore: normalizedSubmission.maxScore || 100,
      weight: null,
      dueDate: normalizedSubmission.dueDate || null,
      externalIds: normalizedSubmission.externalIds,
      metadata: {
        source: 'submission',
        platform: normalizedSubmission.platform,
        extractedAt: new Date().toISOString()
      }
    };
  }

  mergeGradeItems(existingGradeItems, newGradeItems) {
    const merged = [...existingGradeItems];

    for (const newItem of newGradeItems) {
      const existing = merged.find(item =>
        item.courseId === newItem.courseId &&
        item.name === newItem.name
      );

      if (!existing) {
        merged.push(newItem);
      }
    }

    return merged;
  }

  enhanceNormalizedData(normalizedData, platform) {
    // Add UUIDs and timestamps if not present
    const enhanceItem = (item, itemType) => {
      if (!item.id) {
        item.id = this.generateUUID();
      }
      if (!item.createdAt) {
        item.createdAt = new Date();
      }
      if (!item.updatedAt) {
        item.updatedAt = new Date();
      }
      if (!item.platform) {
        item.platform = platform;
      }
      item.metadata = {
        ...item.metadata,
        normalizedAt: new Date().toISOString(),
        itemType,
        platform
      };
    };

    Object.entries(normalizedData).forEach(([dataType, items]) => {
      if (Array.isArray(items)) {
        items.forEach(item => enhanceItem(item, dataType));
      }
    });
  }

  generateUUID() {
    const { v4: uuidv4 } = require('uuid');
    return uuidv4();
  }

  validateNormalizedData(normalizedData) {
    const validationErrors = [];

    const validateStudent = (student, index) => {
      const errors = [];
      if (!student.email) errors.push('Email is required');
      if (!student.firstName) errors.push('First name is required');
      if (!student.lastName) errors.push('Last name is required');
      if (!student.externalIds || Object.keys(student.externalIds).length === 0) {
        errors.push('External IDs are required');
      }
      return errors.length > 0 ? { index, errors } : null;
    };

    const validateCourse = (course, index) => {
      const errors = [];
      if (!course.title) errors.push('Title is required');
      if (!course.code) errors.push('Course code is required');
      if (!course.externalIds || Object.keys(course.externalIds).length === 0) {
        errors.push('External IDs are required');
      }
      return errors.length > 0 ? { index, errors } : null;
    };

    const validateGrade = (grade, index) => {
      const errors = [];
      if (!grade.studentId) errors.push('Student ID is required');
      if (!grade.courseId) errors.push('Course ID is required');
      if (typeof grade.score !== 'number') errors.push('Score must be a number');
      if (typeof grade.maxScore !== 'number' || grade.maxScore <= 0) {
        errors.push('Max score must be a positive number');
      }
      return errors.length > 0 ? { index, errors } : null;
    };

    // Validate each data type
    normalizedData.students?.forEach((student, index) => {
      const errors = validateStudent(student, index);
      if (errors) validationErrors.push({ type: 'student', ...errors });
    });

    normalizedData.courses?.forEach((course, index) => {
      const errors = validateCourse(course, index);
      if (errors) validationErrors.push({ type: 'course', ...errors });
    });

    normalizedData.grades?.forEach((grade, index) => {
      const errors = validateGrade(grade, index);
      if (errors) validationErrors.push({ type: 'grade', ...errors });
    });

    if (validationErrors.length > 0) {
      logger.logSync('warn', `Data validation found ${validationErrors.length} issues`, {
        platform: normalizedData.platform,
        validationErrors: validationErrors.slice(0, 10) // Log first 10 errors
      });
    }

    return {
      isValid: validationErrors.length === 0,
      errors: validationErrors
    };
  }

  async denormalizeForPlatform(normalizedData, targetPlatform) {
    // This method would be used when sending data back to a specific platform
    // For now, we'll return the normalized data as-is
    logger.logSync('info', `Denormalizing data for platform: ${targetPlatform}`, {
      targetPlatform
    });

    return normalizedData;
  }
}

module.exports = new DataNormalizer();