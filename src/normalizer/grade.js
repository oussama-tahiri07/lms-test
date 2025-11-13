const logger = require('../utils/logger');
const { v4: uuidv4 } = require('uuid');

class GradeNormalizer {
  normalize(rawGrade, platform) {
    try {
      const normalized = {
        id: this.getOrCreateId(rawGrade),
        studentId: this.normalizeStudentId(rawGrade, platform),
        courseId: this.normalizeCourseId(rawGrade, platform),
        assignmentId: this.normalizeAssignmentId(rawGrade, platform),
        assignmentName: this.normalizeAssignmentName(rawGrade),
        score: this.normalizeScore(rawGrade),
        maxScore: this.normalizeMaxScore(rawGrade),
        percentage: this.normalizePercentage(rawGrade),
        submittedAt: this.normalizeSubmittedAt(rawGrade),
        gradedAt: this.normalizeGradedAt(rawGrade),
        feedback: this.normalizeFeedback(rawGrade),
        graderId: this.normalizeGraderId(rawGrade),
        rubricScores: this.normalizeRubricScores(rawGrade),
        gradeStatus: this.normalizeGradeStatus(rawGrade),
        externalIds: this.normalizeExternalIds(rawGrade, platform),
        metadata: {
          ...this.extractMetadata(rawGrade),
          platform,
          normalizedAt: new Date().toISOString()
        }
      };

      // Add optional fields
      if (rawGrade.weight !== undefined) {
        normalized.weight = rawGrade.weight;
      }

      if (rawGrade.excused !== undefined) {
        normalized.excused = rawGrade.excused;
      }

      if (rawGrade.late !== undefined) {
        normalized.late = rawGrade.late;
      }

      if (rawGrade.missing !== undefined) {
        normalized.missing = rawGrade.missing;
      }

      return this.validateGrade(normalized);

    } catch (error) {
      logger.logSync('warn', `Failed to normalize grade: ${error.message}`, {
        platform,
        rawGrade: this.sanitizeForLogging(rawGrade)
      });
      throw new Error(`Grade normalization failed: ${error.message}`);
    }
  }

  getOrCreateId(rawGrade) {
    return rawGrade.id || uuidv4();
  }

  normalizeStudentId(rawGrade, platform) {
    const possibleFields = ['studentId', 'student_id', 'userid', 'user_id'];

    for (const field of possibleFields) {
      if (rawGrade[field]) {
        return rawGrade[field].toString();
      }
    }

    throw new Error('Student ID is required for grade');
  }

  normalizeCourseId(rawGrade, platform) {
    const possibleFields = ['courseId', 'course_id', 'courseid'];

    for (const field of possibleFields) {
      if (rawGrade[field]) {
        return rawGrade[field].toString();
      }
    }

    throw new Error('Course ID is required for grade');
  }

  normalizeAssignmentId(rawGrade, platform) {
    const possibleFields = ['assignmentId', 'assignment_id', 'assignmentid', 'iteminstance'];

    for (const field of possibleFields) {
      if (rawGrade[field]) {
        return rawGrade[field].toString();
      }
    }

    // Create assignment ID from assignment name if not available
    if (rawGrade.assignmentName || rawGrade.itemname || rawGrade.name) {
      const name = rawGrade.assignmentName || rawGrade.itemname || rawGrade.name;
      return name.toLowerCase().replace(/[^a-z0-9]/g, '_') + '_assignment';
    }

    return 'unknown_assignment';
  }

  normalizeAssignmentName(rawGrade) {
    const possibleFields = [
      'assignmentName', 'assignment_name', 'itemname', 'name', 'grade_item_name'
    ];

    for (const field of possibleFields) {
      if (rawGrade[field] && typeof rawGrade[field] === 'string') {
        return rawGrade[field].trim();
      }
    }

    return 'Unknown Assignment';
  }

  normalizeScore(rawGrade) {
    const possibleFields = ['score', 'grade', 'rawgrade', 'finalgrade'];

    for (const field of possibleFields) {
      if (rawGrade[field] !== undefined && rawGrade[field] !== null) {
        const score = parseFloat(rawGrade[field]);
        if (!isNaN(score)) {
          return score;
        }
      }
    }

    // Try to extract from formatted grade (e.g., "85.00", "A-", "B+")
    if (rawGrade.gradefinal || rawGrade.gradeformatted) {
      const gradeText = rawGrade.gradefinal || rawGrade.gradeformatted;
      const numericMatch = gradeText.match(/(\d+\.?\d*)/);
      if (numericMatch) {
        return parseFloat(numericMatch[1]);
      }
    }

    throw new Error('Valid numeric score is required for grade');
  }

  normalizeMaxScore(rawGrade) {
    const possibleFields = [
      'maxScore', 'max_score', 'grademax', 'points_possible', 'max_grade'
    ];

    for (const field of possibleFields) {
      if (rawGrade[field] !== undefined && rawGrade[field] !== null) {
        const maxScore = parseFloat(rawGrade[field]);
        if (!isNaN(maxScore) && maxScore > 0) {
          return maxScore;
        }
      }
    }

    // Default to 100 if max score not specified
    return 100;
  }

  normalizePercentage(rawGrade) {
    // Calculate percentage if score and maxScore are available
    if (typeof rawGrade.score === 'number' && typeof rawGrade.maxScore === 'number') {
      if (rawGrade.maxScore > 0) {
        return Math.round((rawGrade.score / rawGrade.maxScore) * 100 * 100) / 100; // Round to 2 decimals
      }
    }

    // Look for explicit percentage fields
    const possibleFields = ['percentage', 'perc', 'gradepercentage'];

    for (const field of possibleFields) {
      if (rawGrade[field] !== undefined && rawGrade[field] !== null) {
        const percentage = parseFloat(rawGrade[field]);
        if (!isNaN(percentage)) {
          return percentage;
        }
      }
    }

    // Calculate from current normalized values
    const score = this.normalizeScore(rawGrade);
    const maxScore = this.normalizeMaxScore(rawGrade);

    if (maxScore > 0) {
      return Math.round((score / maxScore) * 100 * 100) / 100;
    }

    return null;
  }

  normalizeSubmittedAt(rawGrade) {
    const dateFields = [
      'submittedAt', 'submitted_at', 'timecreated', 'created_at',
      'submission_date', 'date_submitted'
    ];

    for (const field of dateFields) {
      if (rawGrade[field]) {
        const date = new Date(
          field.includes('timecreated') || field.includes('timecreated') ? rawGrade[field] * 1000 : rawGrade[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Submitted date is optional
  }

  normalizeGradedAt(rawGrade) {
    const dateFields = [
      'gradedAt', 'graded_at', 'datemodified', 'timemodified', 'dategraded',
      'modified_at', 'last_modified'
    ];

    for (const field of dateFields) {
      if (rawGrade[field]) {
        const date = new Date(
          field.includes('timemodified') || field.includes('datemodified') || field.includes('dategraded')
            ? rawGrade[field] * 1000
            : rawGrade[field]
        );
        if (!isNaN(date.getTime())) {
          return date;
        }
      }
    }

    return null; // Graded date is optional
  }

  normalizeFeedback(rawGrade) {
    const possibleFields = [
      'feedback', 'feedback_text', 'comment', 'comments', 'submission_comment'
    ];

    for (const field of possibleFields) {
      if (rawGrade[field]) {
        if (typeof rawGrade[field] === 'string') {
          return rawGrade[field].trim();
        }
        if (Array.isArray(rawGrade[field])) {
          return rawGrade[field]
            .map(item => (typeof item === 'string' ? item : item.comment || item.text))
            .filter(Boolean)
            .join('\n');
        }
      }
    }

    // Try to extract from submission comments array (Canvas)
    if (rawGrade.submission_comments && Array.isArray(rawGrade.submission_comments)) {
      const comments = rawGrade.submission_comments
        .map(comment => comment.comment)
        .filter(Boolean);
      if (comments.length > 0) {
        return comments.join('\n');
      }
    }

    return null; // Feedback is optional
  }

  normalizeGraderId(rawGrade) {
    const possibleFields = ['graderId', 'grader_id', 'grader', 'graded_by', 'markerid'];

    for (const field of possibleFields) {
      if (rawGrade[field]) {
        return rawGrade[field].toString();
      }
    }

    return null; // Grader ID is optional
  }

  normalizeRubricScores(rawGrade) {
    if (rawGrade.rubricScores && typeof rawGrade.rubricScores === 'object') {
      return rawGrade.rubricScores;
    }

    // Try to extract from rubric assessment
    if (rawGrade.rubric_assessment && typeof rawGrade.rubric_assessment === 'object') {
      const rubricScores = {};
      Object.entries(rawGrade.rubric_assessment).forEach(([criterionId, assessment]) => {
        rubricScores[criterionId] = {
          score: assessment.score,
          comments: assessment.comments
        };
      });
      return rubricScores;
    }

    return {};
  }

  normalizeGradeStatus(rawGrade) {
    const possibleFields = [
      'gradeStatus', 'grade_status', 'status', 'workflow_state', 'state'
    ];

    for (const field of possibleFields) {
      if (rawGrade[field] && typeof rawGrade[field] === 'string') {
        return rawGrade[field].toLowerCase();
      }
    }

    // Try to determine status from other fields
    if (rawGrade.excused) return 'excused';
    if (rawGrade.missing) return 'missing';
    if (rawGrade.late) return 'late';
    if (rawGrade.score !== undefined && rawGrade.score !== null) return 'graded';
    if (rawGrade.score === null) return 'not_graded';

    return 'unknown';
  }

  normalizeExternalIds(rawGrade, platform) {
    const externalIds = { ...rawGrade.externalIds };

    // Add the specific platform external ID if not already present
    if (rawGrade.externalId && !externalIds[platform]) {
      externalIds[platform] = rawGrade.externalId;
    }

    // Add ID-based external IDs for common fields
    const idFields = {
      moodle: ['id', 'itemid'],
      canvas: ['id'],
      generic: ['id']
    };

    const platformFields = idFields[platform] || idFields.generic;
    for (const field of platformFields) {
      if (rawGrade[field] && !externalIds[platform]) {
        externalIds[platform] = rawGrade[field].toString();
        break;
      }
    }

    return externalIds;
  }

  extractMetadata(rawGrade) {
    const metadata = { ...rawGrade.metadata };

    // Extract commonly useful metadata fields
    const metadataFields = [
      'itemtype', 'itemmodule', 'iteminstance', 'category', 'scaleid',
      'outcome_id', 'grade_id', 'user_grade', 'finalgrade', 'hidden',
      'locked', 'lockeduntil', 'weightoverride', 'excluded', 'grade_letter'
    ];

    metadataFields.forEach(field => {
      if (rawGrade[field] !== undefined) {
        metadata[field] = rawGrade[field];
      }
    });

    return metadata;
  }

  validateGrade(normalizedGrade) {
    const requiredFields = ['id', 'studentId', 'courseId', 'assignmentId', 'score', 'maxScore'];
    const missingFields = requiredFields.filter(field => normalizedGrade[field] === undefined);

    if (missingFields.length > 0) {
      throw new Error(`Missing required fields: ${missingFields.join(', ')}`);
    }

    // Validate numeric fields
    if (typeof normalizedGrade.score !== 'number') {
      throw new Error('Score must be a number');
    }

    if (typeof normalizedGrade.maxScore !== 'number' || normalizedGrade.maxScore <= 0) {
      throw new Error('Max score must be a positive number');
    }

    // Validate score range
    if (normalizedGrade.score < 0 || normalizedGrade.score > normalizedGrade.maxScore) {
      logger.logSync('warn', `Grade score ${normalizedGrade.score} outside expected range 0-${normalizedGrade.maxScore}`, {
        gradeId: normalizedGrade.id
      });
    }

    return normalizedGrade;
  }

  sanitizeForLogging(rawGrade) {
    // Remove sensitive information before logging
    const sanitized = { ...rawGrade };
    delete sanitized.feedback;

    return sanitized;
  }

  // Calculate grade statistics
  calculateGradeStats(grades) {
    if (!Array.isArray(grades) || grades.length === 0) {
      return {
        count: 0,
        average: 0,
        median: 0,
        min: 0,
        max: 0,
        standardDeviation: 0
      };
    }

    const validGrades = grades.filter(grade => typeof grade.score === 'number');
    const scores = validGrades.map(grade => grade.score);

    scores.sort((a, b) => a - b);

    const count = scores.length;
    const sum = scores.reduce((acc, score) => acc + score, 0);
    const average = sum / count;
    const median = count % 2 === 0
      ? (scores[count / 2 - 1] + scores[count / 2]) / 2
      : scores[Math.floor(count / 2)];

    const min = scores[0];
    const max = scores[count - 1];

    // Calculate standard deviation
    const squaredDifferences = scores.map(score => Math.pow(score - average, 2));
    const averageSquaredDifference = squaredDifferences.reduce((acc, diff) => acc + diff, 0) / count;
    const standardDeviation = Math.sqrt(averageSquaredDifference);

    return {
      count,
      average: Math.round(average * 100) / 100,
      median: Math.round(median * 100) / 100,
      min: Math.round(min * 100) / 100,
      max: Math.round(max * 100) / 100,
      standardDeviation: Math.round(standardDeviation * 100) / 100
    };
  }
}

module.exports = new GradeNormalizer();